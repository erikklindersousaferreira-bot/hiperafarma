"""
Leitor RTSP próprio — para câmeras que o FFmpeg não consegue abrir (ex.: Yoosee/GW).

Essas câmeras respondem "400 Bad Request" a qualquer DESCRIBE que leve senha. Então aqui o vídeo é
pedido do jeito que elas aceitam: OPTIONS -> SETUP -> PLAY (sem DESCRIBE com senha), com o vídeo
vindo pela MESMA conexão TCP (RTP intercalado). Os pacotes RTP são remontados (H.264 ou H.265) e
decodificados com PyAV. Tudo fica na memória; nada é gravado.

Mesma "cara" do cv2.VideoCapture: isOpened() / read() / release(), mais .erro e .passos (diagnóstico).
"""
from __future__ import annotations

import base64
import hashlib
import re
import socket
import struct
import time
from urllib.parse import unquote, urlsplit

FIM = b"\r\n\r\n"
UA = "LibVLC/3.0.20 (LIVE555 Streaming Media v2016.11.28)"


class _Resposta:
    def __init__(self, codigo: int, cab: dict, corpo: bytes, linha: str):
        self.codigo, self.cab, self.corpo, self.linha = codigo, cab, corpo, linha


class LeitorRTSP:
    def __init__(self, url: str, timeout_s: float = 8, faixas: tuple[str, ...] | None = None):
        self.erro: str | None = None
        self.passos: list[str] = []
        self._sk: socket.socket | None = None
        self._buf = b""
        self._cseq = 0
        self._sessao: str | None = None
        self._digest: dict | None = None
        self._basic = False
        self._codec = None
        self._tipo: str | None = None       # "h264" | "h265"
        self._votos = {"h264": 0, "h265": 0}
        self._pendentes: list[bytes] = []   # NALs antes de saber o codec
        self._frag: bytearray | None = None
        self._quadros: list = []
        self._canal_video = 0
        self._ultimo_keepalive = time.monotonic()
        self._timeout = timeout_s

        p = urlsplit(url)
        self.usuario = unquote(p.username or "")
        self.senha = unquote(p.password or "")
        self.host, self.porta = p.hostname, p.port or 554
        caminho = p.path or "/"
        if p.query:
            caminho += "?" + p.query
        self.faixas = faixas or ("track1", "trackID=0", "trackID=1", "streamid=0", "track0", "")
        # algumas câmeras só aceitam o endereço sem a porta (rtsp://ip/onvif1)
        formas = [f"rtsp://{self.host}:{self.porta}{caminho}"]
        if self.porta == 554:
            formas.append(f"rtsp://{self.host}{caminho}")
        for forma in formas:
            self.url = forma
            self._cseq, self._sessao, self._digest, self._basic = 0, None, None, False
            self.passos.append(f"— tentando {forma.split('//', 1)[1].replace(self.host, 'câmera', 1)}")
            try:
                self._conectar()
                self.erro = None
                break
            except Exception as e:
                ultimos = " | ".join(p for p in self.passos[-3:] if not p.startswith("—"))
                self.erro = f"{type(e).__name__}: {e}. Últimos passos: {ultimos}"
                if self._sk:
                    try:
                        self._sk.close()
                    except OSError:
                        pass
                    self._sk = None
        if self.erro:
            self.release()

    # ---- protocolo -------------------------------------------------------------------
    def _abrir_socket(self):
        if self._sk:
            try:
                self._sk.close()
            except OSError:
                pass
        self._sk = socket.create_connection((self.host, self.porta), timeout=self._timeout)
        self._sk.settimeout(self._timeout)
        self._buf = b""

    def _autorizacao(self, metodo: str, uri: str) -> dict:
        if self._digest:
            d = self._digest
            ha1 = hashlib.md5(f"{self.usuario}:{d['realm']}:{self.senha}".encode()).hexdigest()
            ha2 = hashlib.md5(f"{metodo}:{uri}".encode()).hexdigest()
            resp = hashlib.md5(f"{ha1}:{d['nonce']}:{ha2}".encode()).hexdigest()
            return {"Authorization": f'Digest username="{self.usuario}", realm="{d["realm"]}", nonce="{d["nonce"]}", uri="{uri}", response="{resp}"'}
        if self._basic:
            return {"Authorization": "Basic " + base64.b64encode(f"{self.usuario}:{self.senha}".encode()).decode()}
        return {}

    def _ler_resposta(self) -> _Resposta:
        prazo = time.monotonic() + self._timeout
        while True:
            # pula vídeo intercalado que chegue antes da resposta
            while self._buf[:1] == b"$" and len(self._buf) >= 4:
                n = struct.unpack(">H", self._buf[2:4])[0]
                if len(self._buf) < 4 + n:
                    break
                self._buf = self._buf[4 + n:]
            if FIM in self._buf and self._buf[:1] != b"$":
                cab_bruto, resto = self._buf.split(FIM, 1)
                texto = cab_bruto.decode("latin-1")
                linhas = texto.split("\r\n")
                cab = {}
                for ln in linhas[1:]:
                    if ":" in ln:
                        k, v = ln.split(":", 1)
                        cab.setdefault(k.strip().lower(), v.strip())
                n = int(cab.get("content-length", "0") or 0)
                while len(resto) < n:
                    resto += self._receber()
                corpo, self._buf = resto[:n], resto[n:]
                m = re.match(r"RTSP/1\.\d\s+(\d{3})", linhas[0])
                return _Resposta(int(m.group(1)) if m else 0, cab, corpo, linhas[0][:80])
            if time.monotonic() > prazo:
                raise TimeoutError("a câmera não respondeu")
            self._buf += self._receber()

    def _receber(self) -> bytes:
        dados = self._sk.recv(65536)
        if not dados:
            raise ConnectionError("a câmera fechou a conexão")
        return dados

    def _pedir(self, metodo: str, uri: str, extra: dict | None = None, auth: bool = True) -> _Resposta:
        self._cseq += 1
        cab = {"CSeq": str(self._cseq), "User-Agent": UA}
        if self._sessao:
            cab["Session"] = self._sessao
        if auth:
            cab.update(self._autorizacao(metodo, uri))
        cab.update(extra or {})
        msg = f"{metodo} {uri} RTSP/1.0\r\n" + "".join(f"{k}: {v}\r\n" for k, v in cab.items()) + "\r\n"
        rotulo = f"{metodo} {uri.replace(self.url, '') or '(endereço)'}{' com senha' if 'Authorization' in cab else ''}"
        try:
            self._sk.sendall(msg.encode())
            r = self._ler_resposta()
        except (ConnectionError, TimeoutError, OSError) as e:
            self.passos.append(f"{rotulo} → sem resposta ({e})")
            raise
        self.passos.append(f"{rotulo} → {r.linha}")
        return r

    def _guardar_desafio(self, r: _Resposta) -> bool:
        aut = r.cab.get("www-authenticate", "")
        if aut.lower().startswith("digest"):
            campos = dict(re.findall(r'(\w+)="?([^",]*)"?', aut))
            self._digest = {"realm": campos.get("realm", ""), "nonce": campos.get("nonce", "")}
            return True
        if aut.lower().startswith("basic"):
            self._basic = True
            return True
        return False

    def _pedir_com_senha(self, metodo: str, uri: str, extra: dict | None = None) -> _Resposta:
        """Pede; se vier 401, responde ao desafio na mesma conexão (ou numa nova, se a câmera fechar)."""
        r = self._pedir(metodo, uri, extra)
        if r.codigo == 401 and self._guardar_desafio(r):
            try:
                r = self._pedir(metodo, uri, extra)
            except (ConnectionError, TimeoutError, OSError):
                self._abrir_socket()
                r = self._pedir(metodo, uri, extra)
        return r

    def _tentar(self, metodo, uri, extra=None, auth=True, com_senha=False):
        """Um pedido; se a câmera fechar a conexão, abre outra e repete uma vez."""
        fn = self._pedir_com_senha if com_senha else (lambda m, u, e: self._pedir(m, u, e, auth=auth))
        try:
            return fn(metodo, uri, extra)
        except (ConnectionError, TimeoutError, OSError):
            self._abrir_socket()
            return fn(metodo, uri, extra)

    def _conectar(self):
        self._abrir_socket()
        try:
            r = self._tentar("OPTIONS", self.url, auth=False)
            if r.codigo == 401:
                self._guardar_desafio(r)
        except (ConnectionError, TimeoutError, OSError):
            self._abrir_socket()
        # Sem DESCRIBE com senha (é ele que dá 400 nessas câmeras). Sem senha, só pra pegar o desafio/SDP.
        sdp = b""
        if not (self._digest or self._basic):
            try:
                r = self._tentar("DESCRIBE", self.url, {"Accept": "application/sdp"}, auth=False)
                if r.codigo == 401:
                    self._guardar_desafio(r)
                elif r.codigo == 200:
                    sdp = r.corpo
            except (ConnectionError, TimeoutError, OSError):
                self._abrir_socket()
        if sdp:
            self._ler_sdp(sdp)

        transporte = {"Transport": "RTP/AVP/TCP;unicast;interleaved=0-1"}
        ok = False
        for faixa in self.faixas:
            uri = f"{self.url.rstrip('/')}/{faixa}" if faixa else self.url
            try:
                r = self._tentar("SETUP", uri, transporte, com_senha=True)
            except (ConnectionError, TimeoutError, OSError):
                self._abrir_socket()
                continue
            if r.codigo == 400 and (self._digest or self._basic):
                # algumas câmeras aceitam SETUP/PLAY sem senha
                try:
                    r2 = self._tentar("SETUP", uri, transporte, auth=False)
                except (ConnectionError, TimeoutError, OSError):
                    self._abrir_socket()
                    continue
                if r2.codigo == 200:
                    r = r2
                    self._digest, self._basic = None, False
            if r.codigo == 200:
                self._sessao = r.cab.get("session", "").split(";")[0] or None
                m = re.search(r"interleaved=(\d+)", r.cab.get("transport", ""))
                self._canal_video = int(m.group(1)) if m else 0
                ok = True
                break
            if r.codigo in (401, 403):
                break   # senha: não adianta tentar outras faixas
        if not ok:
            raise ConnectionError("a câmera não aceitou o pedido de vídeo (SETUP)")
        r = self._tentar("PLAY", self.url, {"Range": "npt=0.000-"}, com_senha=True)
        if r.codigo != 200:
            raise ConnectionError(f"a câmera recusou o PLAY ({r.linha})")
        self._ultimo_keepalive = time.monotonic()

    def _ler_sdp(self, sdp: bytes):
        t = sdp.decode("latin-1").lower()
        if "h265" in t or "hevc" in t:
            self._tipo = "h265"
        elif "h264" in t:
            self._tipo = "h264"
        faixas = re.findall(r"a=control:([^\r\n]+)", sdp.decode("latin-1"))
        controle = [f for f in faixas if f.strip() not in ("*", "")]
        if controle:
            f = controle[0].strip()
            if f.startswith("rtsp://"):
                f = f.split(self.url.rstrip("/") + "/", 1)[-1] if self.url in f else f.rsplit("/", 1)[-1]
            self.faixas = (f,) + tuple(x for x in self.faixas if x != f)

    # ---- vídeo ------------------------------------------------------------------------
    def _proximo_rtp(self) -> tuple[int, bytes] | None:
        while True:
            if self._buf[:1] == b"$":
                if len(self._buf) >= 4:
                    canal = self._buf[1]
                    n = struct.unpack(">H", self._buf[2:4])[0]
                    if len(self._buf) >= 4 + n:
                        pacote = self._buf[4:4 + n]
                        self._buf = self._buf[4 + n:]
                        return canal, pacote
            elif self._buf.startswith(b"RTSP/"):
                if FIM in self._buf:
                    self._ler_resposta()  # resposta do keep-alive
                    continue
            elif self._buf:
                i = self._buf.find(b"$")
                self._buf = self._buf[i:] if i >= 0 else b""  # lixo: ressincroniza
                continue
            self._buf += self._receber()

    def _nal(self, nal: bytes):
        if not nal:
            return
        if self._tipo is None:
            self._votar(nal)
            self._pendentes.append(nal)
            if max(self._votos.values()) >= 2 or len(self._pendentes) > 400:
                self._tipo = "h265" if self._votos["h265"] > self._votos["h264"] else "h264"
                for n in self._pendentes:
                    self._decodificar(n)
                self._pendentes = []
            return
        self._decodificar(nal)

    def _votar(self, nal: bytes):
        b0 = nal[0]
        if len(nal) > 1 and nal[1] == 0x01 and ((b0 >> 1) & 0x3F) in (32, 33, 34, 19, 20, 1):
            self._votos["h265"] += 1
        elif b0 & 0x1F in (7, 8, 5) and not b0 & 0x80:
            self._votos["h264"] += 1

    def _decodificar(self, nal: bytes):
        import av
        if self._codec is None:
            self._codec = av.CodecContext.create("hevc" if self._tipo == "h265" else "h264", "r")
            self._codec.thread_type = "AUTO"
        for pac in self._codec.parse(b"\x00\x00\x00\x01" + nal):
            try:
                for q in self._codec.decode(pac):
                    self._quadros.append(q)
            except Exception:
                pass  # quadro sem referência ainda (espera o próximo quadro-chave)

    def _rtp(self, pacote: bytes):
        if len(pacote) < 12:
            return
        cc = pacote[0] & 0x0F
        ext = pacote[0] & 0x10
        pad = pacote[0] & 0x20
        i = 12 + 4 * cc
        if ext and len(pacote) >= i + 4:
            i += 4 + 4 * struct.unpack(">H", pacote[i + 2:i + 4])[0]
        fim = len(pacote) - (pacote[-1] if pad else 0)
        carga = pacote[i:fim]
        if not carga:
            return
        if self._tipo == "h265" or (self._tipo is None and self._parece_h265(carga)):
            self._h265(carga)
        else:
            self._h264(carga)

    @staticmethod
    def _parece_h265(c: bytes) -> bool:
        return len(c) > 2 and c[1] == 0x01 and ((c[0] >> 1) & 0x3F) in (32, 33, 34, 48, 49, 19, 20, 1, 39)

    def _h264(self, c: bytes):
        t = c[0] & 0x1F
        if t == 24:  # STAP-A
            i = 1
            while i + 2 <= len(c):
                n = struct.unpack(">H", c[i:i + 2])[0]
                self._nal(c[i + 2:i + 2 + n])
                i += 2 + n
        elif t == 28 and len(c) > 2:  # FU-A
            ini, fim = c[1] & 0x80, c[1] & 0x40
            if ini:
                self._frag = bytearray([(c[0] & 0xE0) | (c[1] & 0x1F)]) + c[2:]
            elif self._frag is not None:
                self._frag += c[2:]
            if fim and self._frag is not None:
                self._nal(bytes(self._frag))
                self._frag = None
        else:
            self._nal(c)

    def _h265(self, c: bytes):
        t = (c[0] >> 1) & 0x3F
        if t == 48:  # AP
            i = 2
            while i + 2 <= len(c):
                n = struct.unpack(">H", c[i:i + 2])[0]
                self._nal(c[i + 2:i + 2 + n])
                i += 2 + n
        elif t == 49 and len(c) > 3:  # FU
            ini, fim, tipo = c[2] & 0x80, c[2] & 0x40, c[2] & 0x3F
            if ini:
                self._frag = bytearray([(c[0] & 0x81) | (tipo << 1), c[1]]) + c[3:]
            elif self._frag is not None:
                self._frag += c[3:]
            if fim and self._frag is not None:
                self._nal(bytes(self._frag))
                self._frag = None
        else:
            self._nal(c)

    # ---- interface tipo VideoCapture -----------------------------------------------------
    def isOpened(self) -> bool:
        return self._sk is not None and self.erro is None

    def read(self):
        if not self.isOpened():
            return False, None
        try:
            prazo = time.monotonic() + self._timeout
            while not self._quadros:
                if time.monotonic() > prazo:
                    raise TimeoutError("chegou conexão, mas nenhum quadro de vídeo")
                if time.monotonic() - self._ultimo_keepalive > 25:   # mantém a sessão viva
                    self._ultimo_keepalive = time.monotonic()
                    self._cseq += 1
                    cab = {"CSeq": str(self._cseq), "User-Agent": UA, **({"Session": self._sessao} if self._sessao else {}),
                           **self._autorizacao("GET_PARAMETER", self.url)}
                    self._sk.sendall((f"GET_PARAMETER {self.url} RTSP/1.0\r\n" + "".join(f"{k}: {v}\r\n" for k, v in cab.items()) + "\r\n").encode())
                canal, pac = self._proximo_rtp()
                if canal == self._canal_video:
                    self._rtp(pac)
            q = self._quadros[-1]
            self._quadros.clear()   # só o mais recente (a IA nunca fica atrasada)
            return True, q.to_ndarray(format="bgr24")
        except Exception as e:
            self.erro = f"{type(e).__name__}: {e}"[:160]
            return False, None

    def set(self, *_a):
        return False

    def release(self) -> None:
        if self._sk is not None:
            try:
                if self._sessao:
                    self._cseq += 1
                    self._sk.sendall(f"TEARDOWN {self.url} RTSP/1.0\r\nCSeq: {self._cseq}\r\nSession: {self._sessao}\r\n\r\n".encode())
            except OSError:
                pass
            try:
                self._sk.close()
            except OSError:
                pass
        self._sk = None
