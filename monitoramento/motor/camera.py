"""
Captura da câmera em uma thread própria, sempre com o quadro mais recente (descarta os antigos,
pra IA nunca ficar atrasada). Se a câmera cair, tenta reconectar sozinha.

Fontes: webcam local (índice 0, 1, 2...) ou câmera de segurança pela rede (URL rtsp://, ver cameras_rede.py).
"""
from __future__ import annotations

import platform
import threading
import time
from dataclasses import dataclass

import cv2
import numpy as np

WINDOWS = platform.system() == "Windows"


def _abrir(fonte, largura: int, altura: int):
    if isinstance(fonte, int):
        # DirectShow abre a webcam bem mais rápido no Windows que o padrão (MSMF)
        cap = cv2.VideoCapture(fonte, cv2.CAP_DSHOW) if WINDOWS else cv2.VideoCapture(fonte)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, largura)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, altura)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    else:
        from .cameras_rede import abrir
        if isinstance(fonte, dict):
            cap = abrir(fonte["url"], transporte=fonte.get("transporte", "tcp"))
        else:
            cap = abrir(str(fonte))  # câmera de rede (RTSP por TCP, com tempo limite)
    return cap


def listar_cameras(max_indice: int = 5) -> list[dict]:
    """Testa os índices de webcam e devolve as que abrem e entregam imagem."""
    achadas = []
    for i in range(max_indice):
        cap = _abrir(i, 640, 480)
        ok = cap.isOpened()
        if ok:
            lido, quadro = cap.read()
            if lido and quadro is not None:
                h, w = quadro.shape[:2]
                achadas.append({"indice": i, "nome": "Câmera integrada" if i == 0 else f"Câmera {i}", "resolucao": f"{w}x{h}"})
        cap.release()
    return achadas


def recortar(img: np.ndarray, parte: str) -> np.ndarray:
    """Só uma das imagens de uma câmera de 2 lentes (metade de cima/baixo/esquerda/direita)."""
    h, w = img.shape[:2]
    if parte == "cima":
        return img[: h // 2]
    if parte == "baixo":
        return img[h // 2:]
    if parte == "esquerda":
        return img[:, : w // 2]
    if parte == "direita":
        return img[:, w // 2:]
    return img


@dataclass
class Quadro:
    imagem: np.ndarray
    numero: int
    capturado_em: float  # time.monotonic()


class Captura:
    def __init__(self, fonte, largura: int = 1280, altura: int = 720):
        self.fonte = fonte
        self.recorte = fonte.get("recorte", "inteira") if isinstance(fonte, dict) else "inteira"
        self.largura = largura
        self.altura = altura
        self.status = "parada"  # parada | conectando | ao_vivo | reconectando | erro
        self.erro: str | None = None
        self.reconexoes = 0
        self.resolucao: tuple[int, int] | None = None
        self.fps = 0.0
        self._ultimo: Quadro | None = None
        self._trava = threading.Lock()
        self._parar = threading.Event()
        self._thread: threading.Thread | None = None

    def iniciar(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._parar.clear()
        self._thread = threading.Thread(target=self._loop, name="captura", daemon=True)
        self._thread.start()

    def encerrar(self) -> None:
        self._parar.set()
        if self._thread:
            self._thread.join(timeout=3)
        self.status = "parada"
        with self._trava:
            self._ultimo = None

    def ultimo(self) -> Quadro | None:
        with self._trava:
            return self._ultimo

    def _loop(self) -> None:
        numero = 0
        espera = 1.0
        while not self._parar.is_set():
            self.status = "conectando" if self.reconexoes == 0 else "reconectando"
            cap = _abrir(self.fonte, self.largura, self.altura)
            if not cap.isOpened():
                cap.release()
                self.erro = ("Não conectou na câmera de rede (desligada, fora do Wi-Fi ou senha mudou?). Tentando de novo…"
                             if not isinstance(self.fonte, int) else "Não foi possível abrir a câmera (está em uso por outro programa?).")
                self.status = "reconectando"
                self.reconexoes += 1
                self._parar.wait(espera)
                espera = min(espera * 2, 10)
                continue
            self.erro = None
            espera = 1.0
            falhas = 0
            janela_t = time.monotonic()
            janela_n = 0
            while not self._parar.is_set():
                lido, img = cap.read()
                if not lido or img is None:
                    falhas += 1
                    if falhas >= 15:
                        self.erro = "A câmera parou de enviar imagem. Reconectando…"
                        break
                    time.sleep(0.02)
                    continue
                falhas = 0
                img = recortar(img, self.recorte)
                numero += 1
                h, w = img.shape[:2]
                self.resolucao = (w, h)
                self.status = "ao_vivo"
                with self._trava:
                    self._ultimo = Quadro(img, numero, time.monotonic())
                janela_n += 1
                agora = time.monotonic()
                if agora - janela_t >= 1.0:
                    self.fps = janela_n / (agora - janela_t)
                    janela_t, janela_n = agora, 0
            cap.release()
            if not self._parar.is_set():
                self.reconexoes += 1
                self.status = "reconectando"
                self._parar.wait(1.0)
        self.status = "parada"
