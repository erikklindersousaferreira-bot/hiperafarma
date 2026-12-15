"""
Câmeras de segurança pela rede (RTSP): câmera Wi-Fi (Yoosee etc.), câmera IP e NVR/DVR.

- Fica tudo em monitoramento/dados/cameras_rede.json, NESTE computador (fora do git).
  A senha da câmera precisa ficar guardada para o motor conseguir conectar; ela nunca volta
  para o navegador (o painel só vê "admin:•••").
- Só aceita endereço da rede local (192.168.x.x, 10.x.x.x, 172.16–31.x.x): a imagem não sai
  da loja e o motor não vira ponte para a internet.
"""
from __future__ import annotations

import base64
import hashlib
import ipaddress
import json
import re
import os
import socket
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

# RTSP por TCP é bem mais estável no Wi-Fi (por UDP a imagem vem cinza/quebrada)
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")

import cv2  # noqa: E402

# caminho do vídeo por marca. {canal} = canal do NVR; fluxo: principal (HD) ou leve (sub-stream)
MARCAS = {
    "yoosee": {
        "nome": "Yoosee (câmera Wi-Fi)", "porta": 554, "usuario": "admin", "canal": False,
        "principal": "/onvif1", "leve": "/onvif2",
    },
    "intelbras": {
        "nome": "Intelbras / Dahua (NVR, DVR ou câmera IP)", "porta": 554, "usuario": "admin", "canal": True,
        "principal": "/cam/realmonitor?channel={canal}&subtype=0", "leve": "/cam/realmonitor?channel={canal}&subtype=1",
    },
    "hikvision": {
        "nome": "Hikvision (NVR, DVR ou câmera IP)", "porta": 554, "usuario": "admin", "canal": True,
        "principal": "/Streaming/Channels/{canal}01", "leve": "/Streaming/Channels/{canal}02",
    },
    "xm": {
        "nome": "iCSee / XMEye (câmera ou DVR genérico)", "porta": 554, "usuario": "admin", "canal": True,
        "principal": "/user={usuario}&password={senha}&channel={canal}&stream=0.sdp",
        "leve": "/user={usuario}&password={senha}&channel={canal}&stream=1.sdp",
    },
    "outro": {
        "nome": "Outra marca (digito o caminho)", "porta": 554, "usuario": "admin", "canal": False,
        "principal": "", "leve": "",
    },
}


class ErroCamera(ValueError):
    pass


def ip_local(ip: str) -> str:
    try:
        end = ipaddress.ip_address(ip.strip())
    except ValueError:
        raise ErroCamera("IP inválido. Exemplo: 192.168.0.25")
    if end.version != 4 or not end.is_private or end.is_loopback or end.is_link_local:
        raise ErroCamera("Use o IP da câmera na rede da loja (começa com 192.168, 10. ou 172.16–31).")
    return str(end)


def caminho_video(c: dict, esconder_senha: bool = False) -> str:
    m = MARCAS.get(c["marca"]) or MARCAS["outro"]
    caminho = c.get("caminho") if c["marca"] == "outro" else m[c.get("fluxo", "principal")]
    caminho = (caminho or "").format(canal=int(c.get("canal") or 1), usuario=quote(c.get("usuario", ""), safe=""),
                                     senha="•••" if esconder_senha else quote(c.get("senha", ""), safe=""))
    if caminho and not caminho.startswith("/"):
        caminho = "/" + caminho
    return caminho


def montar_url(c: dict, esconder_senha: bool = False) -> str:
    usuario = c.get("usuario", "")
    senha = "•••" if esconder_senha else quote(c.get("senha", ""), safe="")
    cred = f"{quote(usuario, safe='')}:{senha}@" if usuario else ""
    return f"rtsp://{cred}{c['ip']}:{int(c.get('porta') or 554)}{caminho_video(c, esconder_senha)}"


def validar(dados: dict) -> dict:
    marca = dados.get("marca")
    if marca not in MARCAS:
        raise ErroCamera("Escolha a marca da câmera.")
    porta = int(dados.get("porta") or MARCAS[marca]["porta"])
    if not 1 <= porta <= 65535:
        raise ErroCamera("Porta inválida.")
    canal = int(dados.get("canal") or 1)
    if not 1 <= canal <= 64:
        raise ErroCamera("Canal inválido (1 a 64).")
    fluxo = dados.get("fluxo") or "principal"
    if fluxo not in ("principal", "leve"):
        raise ErroCamera("Qualidade inválida.")
    caminho = (dados.get("caminho") or "").strip()
    if marca == "outro" and (not caminho or any(ch in caminho for ch in " \n\r\t")):
        raise ErroCamera("Digite o caminho do vídeo (ex.: /live/ch0).")
    nome = (dados.get("nome") or "").strip()[:40] or MARCAS[marca]["nome"].split(" (")[0]
    return {
        "nome": nome, "marca": marca, "ip": ip_local(dados.get("ip") or ""), "porta": porta,
        "usuario": (dados.get("usuario") or "").strip()[:64], "senha": (dados.get("senha") or "")[:128],
        "canal": canal, "fluxo": fluxo, "caminho": caminho[:200],
    }


def abrir(url: str, timeout_ms: int = 8000):
    params = []
    if hasattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC"):
        params = [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, timeout_ms, cv2.CAP_PROP_READ_TIMEOUT_MSEC, timeout_ms]
    cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG, params) if params else cv2.VideoCapture(url, cv2.CAP_FFMPEG)
    try:
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    except Exception:
        pass
    return cap


def _porta_aberta(ip: str, porta: int, timeout: float = 1.5) -> bool:
    try:
        with socket.create_connection((ip, porta), timeout=timeout):
            return True
    except OSError:
        return False


# ---- diagnóstico RTSP (sem vídeo): descobre se o erro é senha ou caminho -------------------
CAMINHOS_COMUNS = [
    "/onvif1", "/onvif2", "/live/ch00_0", "/live/ch00_1", "/11", "/12",
    "/cam/realmonitor?channel=1&subtype=0", "/Streaming/Channels/101", "/h264/ch1/main/av_stream",
    "/user={usuario}&password={senha}&channel=1&stream=0.sdp", "/stream1", "/live", "/h264Preview_01_main",
    "/media/video1", "/ch0_0.h264", "/",
]


def _rtsp_pedido(ip: str, porta: int, url: str, cabecalhos: dict, timeout: float = 4) -> tuple[int, dict]:
    linhas = [f"DESCRIBE {url} RTSP/1.0", "CSeq: 2", "Accept: application/sdp", "User-Agent: Hiperafarma-Monitoramento"]
    linhas += [f"{k}: {v}" for k, v in cabecalhos.items()]
    with socket.create_connection((ip, porta), timeout=timeout) as sk:
        sk.settimeout(timeout)
        sk.sendall(("\r\n".join(linhas) + "\r\n\r\n").encode())
        dados = b""
        while b"\r\n\r\n" not in dados and len(dados) < 16384:
            parte = sk.recv(4096)
            if not parte:
                break
            dados += parte
    texto = dados.decode("latin-1")
    m = re.match(r"RTSP/1\.\d\s+(\d{3})", texto)
    cab = {}
    for linha in texto.split("\r\n")[1:]:
        if ":" in linha:
            k, v = linha.split(":", 1)
            cab.setdefault(k.strip().lower(), v.strip())
    return (int(m.group(1)) if m else 0), cab


def rtsp_describe(c: dict, caminho: str | None = None) -> int:
    """Código RTSP do caminho (200 ok, 401 senha, 404 caminho...). 0 = não respondeu direito."""
    alvo = c if caminho is None else {**c, "marca": "outro", "caminho": caminho}
    url_sem = f"rtsp://{c['ip']}:{int(c['porta'])}{caminho_video(alvo)}"
    try:
        cod, cab = _rtsp_pedido(c["ip"], c["porta"], url_sem, {})
        if cod != 401:
            return cod
        aut = cab.get("www-authenticate", "")
        usuario, senha = c.get("usuario", ""), c.get("senha", "")
        if aut.lower().startswith("digest"):
            campos = dict(re.findall(r'(\w+)="?([^",]*)"?', aut))
            realm, nonce = campos.get("realm", ""), campos.get("nonce", "")
            ha1 = hashlib.md5(f"{usuario}:{realm}:{senha}".encode()).hexdigest()
            ha2 = hashlib.md5(f"DESCRIBE:{url_sem}".encode()).hexdigest()
            resp = hashlib.md5(f"{ha1}:{nonce}:{ha2}".encode()).hexdigest()
            hdr = f'Digest username="{usuario}", realm="{realm}", nonce="{nonce}", uri="{url_sem}", response="{resp}"'
        else:
            hdr = "Basic " + base64.b64encode(f"{usuario}:{senha}".encode()).decode()
        cod, _ = _rtsp_pedido(c["ip"], c["porta"], url_sem, {"Authorization": hdr})
        return cod
    except OSError:
        return 0


def _abre_imagem(url: str, timeout_s: float) -> str | None:
    """Resolução se conseguiu 1 quadro, None se não."""
    res: dict = {}

    def tentar():
        cap = abrir(url, int(timeout_s * 1000) - 2000)
        try:
            if not cap.isOpened():
                return
            for _ in range(20):
                lido, img = cap.read()
                if lido and img is not None:
                    h, w = img.shape[:2]
                    res["r"] = f"{w}x{h}"
                    return
        finally:
            cap.release()

    t = threading.Thread(target=tentar, daemon=True)
    t.start()
    t.join(timeout_s)
    return res.get("r")


def testar(c: dict, timeout_s: float = 12) -> dict:
    """Tenta pegar 1 quadro. Se falhar, descobre o motivo (senha ou caminho) e procura o caminho certo."""
    if not _porta_aberta(c["ip"], c["porta"]):
        return {"ok": False, "erro": f"Nada respondeu em {c['ip']}:{c['porta']}. Confira se a câmera está ligada, "
                                     "no mesmo Wi-Fi/roteador do notebook, o IP e a porta (quase sempre 554)."}
    r = _abre_imagem(montar_url(c), timeout_s)
    if r:
        return {"ok": True, "resolucao": r}

    cod = rtsp_describe(c)
    if cod == 401:
        return {"ok": False, "motivo": "senha",
                "erro": "A câmera recusou o usuário ou a senha. O caminho está certo — confira só usuário e senha."}
    if cod == 200:
        return {"ok": False, "motivo": "formato",
                "erro": "Usuário, senha e caminho estão certos, mas a imagem não abriu. Tente a qualidade Leve "
                        "(ou, no app/NVR, mude o vídeo da câmera de H.265 para H.264)."}

    # caminho errado (404/400/sem resposta): testa os caminhos mais comuns com o mesmo usuário e senha
    recusou_senha = False
    for caminho in CAMINHOS_COMUNS:
        cod = rtsp_describe(c, caminho)
        if cod == 401:
            recusou_senha = True
        if cod == 200:
            r = _abre_imagem(montar_url({**c, "marca": "outro", "caminho": caminho}), timeout_s)
            sug = {"marca": "outro", "caminho": caminho}
            mostra = caminho.split("&password")[0]
            if r:
                return {"ok": True, "resolucao": r, "sugestao": sug,
                        "aviso": f"Achei o caminho certo ({mostra}) e já ajustei. É só salvar."}
            return {"ok": False, "motivo": "formato", "sugestao": sug,
                    "erro": f"Achei o caminho ({mostra}) e a senha está certa, mas a imagem não abriu. Tente de novo; "
                            "se continuar, no app/NVR mude o vídeo da câmera de H.265 para H.264."}
    if recusou_senha:
        return {"ok": False, "motivo": "senha", "erro": "A câmera existe, mas recusou o usuário ou a senha. Confira usuário e senha."}
    return {"ok": False, "motivo": "caminho",
            "erro": "A câmera respondeu, mas não achei o caminho do vídeo. Confira a marca escolhida; se for Yoosee, "
                    "veja se a opção de visualização no NVR/ONVIF está ligada no app."}


def procurar(timeout: float = 0.35) -> list[dict]:
    """Procura na rede da loja aparelhos com porta de vídeo (RTSP 554) aberta. Só a rede local."""
    redes = set()
    try:
        import psutil
        for enderecos in psutil.net_if_addrs().values():
            for e in enderecos:
                if e.family == socket.AF_INET:
                    try:
                        ip = ipaddress.ip_address(e.address)
                    except ValueError:
                        continue
                    if ip.is_private and not ip.is_loopback and not ip.is_link_local:
                        redes.add(ipaddress.ip_network(f"{e.address}/24", strict=False))
    except Exception:
        pass
    alvos = [str(h) for r in redes for h in r.hosts()][:2048]

    def ver(ip):
        return ip if _porta_aberta(ip, 554, timeout) else None

    with ThreadPoolExecutor(max_workers=128) as ex:
        achados = [ip for ip in ex.map(ver, alvos) if ip]
    return [{"ip": ip, "porta": 554} for ip in sorted(achados, key=lambda x: tuple(int(p) for p in x.split(".")))]


class Cadastro:
    def __init__(self, arquivo: Path):
        self.arquivo = arquivo
        self._trava = threading.Lock()

    def _ler(self) -> list[dict]:
        if not self.arquivo.exists():
            return []
        try:
            return json.loads(self.arquivo.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            return []

    def _gravar(self, lista: list[dict]) -> None:
        self.arquivo.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.arquivo.with_suffix(".tmp")
        tmp.write_text(json.dumps(lista, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.arquivo)

    def todas(self) -> list[dict]:
        with self._trava:
            return self._ler()

    def obter(self, cid: str) -> dict | None:
        return next((c for c in self.todas() if c["id"] == cid), None)

    def publica(self, c: dict) -> dict:
        """O que o navegador pode ver (sem senha)."""
        return {"id": c["id"], "chave": c["id"], "nome": c["nome"], "marca": c["marca"], "ip": c["ip"], "porta": c["porta"],
                "usuario": c["usuario"], "canal": c["canal"], "fluxo": c["fluxo"], "caminho": c.get("caminho", ""),
                "endereco": montar_url(c, esconder_senha=True), "rede": True}

    def adicionar(self, c: dict) -> dict:
        with self._trava:
            lista = self._ler()
            if len(lista) >= 32:
                raise ErroCamera("Limite de 32 câmeras de rede.")
            novo = {**c, "id": f"rede-{uuid.uuid4().hex[:8]}", "criado_em": time.time()}
            lista.append(novo)
            self._gravar(lista)
            return novo

    def atualizar(self, cid: str, c: dict) -> dict:
        with self._trava:
            lista = self._ler()
            for i, atual in enumerate(lista):
                if atual["id"] == cid:
                    if not c.get("senha"):          # senha em branco = manter a que já estava
                        c = {**c, "senha": atual.get("senha", "")}
                    lista[i] = {**atual, **c, "id": cid}
                    self._gravar(lista)
                    return lista[i]
            raise ErroCamera("Câmera não encontrada.")

    def remover(self, cid: str) -> None:
        with self._trava:
            lista = self._ler()
            nova = [c for c in lista if c["id"] != cid]
            if len(nova) == len(lista):
                raise ErroCamera("Câmera não encontrada.")
            self._gravar(nova)
