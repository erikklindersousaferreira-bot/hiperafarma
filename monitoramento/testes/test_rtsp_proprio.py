"""
Leitor RTSP próprio contra uma "Yoosee de mentira" que imita o defeito real:
DESCRIBE com senha -> 400; SETUP/PLAY com senha (digest) -> 200; vídeo RTP intercalado no TCP.
Testa H.264 e H.265, pacotes fragmentados (FU) e senha errada.
"""
import hashlib
from fractions import Fraction
import re
import socket
import struct
import threading

import numpy as np
import pytest

av = pytest.importorskip("av")

from motor.rtsp_proprio import LeitorRTSP  # noqa: E402

SENHA = "Hipera_26"


def _nals(codec: str) -> list[bytes]:
    enc = av.CodecContext.create("libx265" if codec == "h265" else "libx264", "w")
    enc.width, enc.height, enc.pix_fmt = 320, 240, "yuv420p"
    enc.time_base = Fraction(1, 10)
    enc.framerate = Fraction(10, 1)
    enc.options = {"x265-params": "log-level=none:keyint=5:repeat-headers=1"} if codec == "h265" else {"g": "5", "repeat-headers": "1", "x264-params": "repeat-headers=1"}
    enc.open()
    saida = b""
    for i in range(12):
        img = np.full((240, 320, 3), (i * 20) % 255, dtype=np.uint8)
        img[60:180, 80 + i * 5:160 + i * 5] = 255
        q = av.VideoFrame.from_ndarray(img, format="bgr24").reformat(format="yuv420p")
        q.pts = i
        for p in enc.encode(q):
            saida += bytes(p)
    for p in enc.encode(None):
        saida += bytes(p)
    partes = re.split(b"\x00\x00\x00\x01|\x00\x00\x01", saida)
    return [p for p in partes if p]


def _rtp(codec: str, nals: list[bytes]) -> list[bytes]:
    pacotes, seq = [], 0
    for nal in nals:
        if len(nal) <= 1200:
            cargas = [nal]
        elif codec == "h265":
            tipo = (nal[0] >> 1) & 0x3F
            corpo, cargas, i = nal[2:], [], 0
            while i < len(corpo):
                pedaco = corpo[i:i + 1000]
                fu = (0x80 if i == 0 else 0) | (0x40 if i + 1000 >= len(corpo) else 0) | tipo
                cargas.append(bytes([(nal[0] & 0x81) | (49 << 1), nal[1], fu]) + pedaco)
                i += 1000
        else:
            corpo, cargas, i = nal[1:], [], 0
            while i < len(corpo):
                pedaco = corpo[i:i + 1000]
                fu = (0x80 if i == 0 else 0) | (0x40 if i + 1000 >= len(corpo) else 0) | (nal[0] & 0x1F)
                cargas.append(bytes([(nal[0] & 0xE0) | 28, fu]) + pedaco)
                i += 1000
        for c in cargas:
            seq += 1
            pacotes.append(struct.pack(">BBHII", 0x80, 96, seq & 0xFFFF, seq * 900, 1234) + c)
    return pacotes


class YooseeFalsa:
    def __init__(self, codec: str, fecha_apos_401: bool = False, so_sem_porta: bool = False):
        self.fecha_apos_401, self.so_sem_porta = fecha_apos_401, so_sem_porta
        self.pacotes = _rtp(codec, _nals(codec))
        self.sk = socket.socket()
        self.sk.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sk.bind(("127.0.0.1", 0))
        self.sk.listen(5)
        self.porta = self.sk.getsockname()[1]
        threading.Thread(target=self._aceitar, daemon=True).start()

    def _aceitar(self):
        while True:
            try:
                c, _ = self.sk.accept()
            except OSError:
                return
            threading.Thread(target=self._cliente, args=(c,), daemon=True).start()

    def _ok_senha(self, msg: str, metodo: str, uri: str) -> bool:
        m = re.search(r"Authorization: Digest (.*)\r\n", msg)
        if not m:
            return False
        f = dict(re.findall(r'(\w+)="([^"]*)"', m.group(1)))
        ha1 = hashlib.md5(f"admin:IPC:{SENHA}".encode()).hexdigest()
        ha2 = hashlib.md5(f"{metodo}:{f.get('uri')}".encode()).hexdigest()
        return f.get("response") == hashlib.md5(f"{ha1}:n0nce:{ha2}".encode()).hexdigest()

    def _cliente(self, c):
        buf = b""
        try:
            while True:
                while b"\r\n\r\n" not in buf:
                    d = c.recv(4096)
                    if not d:
                        return
                    buf += d
                msg, buf = buf.split(b"\r\n\r\n", 1)
                msg = msg.decode() + "\r\n"
                metodo, uri = msg.split()[0], msg.split()[1]
                cseq = re.search(r"CSeq: (\d+)", msg).group(1)
                tem_auth = "Authorization" in msg
                if self.so_sem_porta and ":%d/" % self.porta in uri:
                    c.sendall(f"RTSP/1.0 400 Bad Request\r\nCSeq: {cseq}\r\n\r\n".encode())
                    continue
                desafio = 'WWW-Authenticate: Digest realm="IPC", nonce="n0nce"\r\n'
                if metodo == "OPTIONS":
                    c.sendall(f"RTSP/1.0 200 OK\r\nCSeq: {cseq}\r\nPublic: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN\r\n\r\n".encode())
                elif metodo == "DESCRIBE":
                    st = "400 Bad Request\r\n" if tem_auth else f"401 Unauthorized\r\n{desafio}"
                    c.sendall(f"RTSP/1.0 {st}CSeq: {cseq}\r\n\r\n".encode())
                    if not tem_auth and self.fecha_apos_401:
                        return
                elif metodo in ("SETUP", "PLAY"):
                    if not tem_auth:
                        c.sendall(f"RTSP/1.0 401 Unauthorized\r\nCSeq: {cseq}\r\n{desafio}\r\n".encode())
                    elif not self._ok_senha(msg, metodo, uri):
                        c.sendall(f"RTSP/1.0 401 Unauthorized\r\nCSeq: {cseq}\r\n{desafio}\r\n".encode())
                    elif metodo == "SETUP":
                        if not uri.endswith("/track1"):
                            c.sendall(f"RTSP/1.0 404 Not Found\r\nCSeq: {cseq}\r\n\r\n".encode())
                            continue
                        c.sendall(f"RTSP/1.0 200 OK\r\nCSeq: {cseq}\r\nSession: 77;timeout=60\r\nTransport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n\r\n".encode())
                    else:
                        c.sendall(f"RTSP/1.0 200 OK\r\nCSeq: {cseq}\r\nSession: 77\r\n\r\n".encode())
                        for p in self.pacotes:
                            c.sendall(b"$\x00" + struct.pack(">H", len(p)) + p)
                        return
                else:
                    c.sendall(f"RTSP/1.0 200 OK\r\nCSeq: {cseq}\r\n\r\n".encode())
        except OSError:
            return
        finally:
            c.close()


@pytest.mark.parametrize("codec", ["h264", "h265"])
def test_abre_video_da_yoosee_com_defeito(codec):
    srv = YooseeFalsa(codec)
    cap = LeitorRTSP(f"rtsp://admin:{SENHA}@127.0.0.1:{srv.porta}/onvif1", timeout_s=5)
    assert cap.isOpened(), (cap.erro, cap.passos)
    ok, img = cap.read()
    assert ok and img.shape == (240, 320, 3), (cap.erro, cap.passos)
    cap.release()


def test_senha_errada_explica():
    srv = YooseeFalsa("h264")
    cap = LeitorRTSP(f"rtsp://admin:errada@127.0.0.1:{srv.porta}/onvif1", timeout_s=3)
    assert not cap.isOpened()
    assert "401" in (cap.erro or "")


def test_teste_de_conexao_descobre_o_leitor_proprio():
    from motor.cameras_rede import testar
    srv = YooseeFalsa("h265")
    c = {"ip": "127.0.0.1", "porta": srv.porta, "usuario": "admin", "senha": SENHA, "marca": "yoosee",
         "fluxo": "principal", "canal": 1, "caminho": "", "transporte": "tcp"}
    r = testar(c, timeout_s=4)
    assert r["ok"] and r["resolucao"] == "320x240", r
    assert r["sugestao"]["transporte"] == "proprio"


def test_camera_que_fecha_a_conexao_depois_do_401():
    srv = YooseeFalsa("h265", fecha_apos_401=True)
    cap = LeitorRTSP(f"rtsp://admin:{SENHA}@127.0.0.1:{srv.porta}/onvif1", timeout_s=4)
    assert cap.isOpened(), (cap.erro, cap.passos)
    assert cap.read()[0], (cap.erro, cap.passos)
    cap.release()
