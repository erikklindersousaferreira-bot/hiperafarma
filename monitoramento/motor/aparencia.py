"""
Aparência temporária da pessoa — só roupa, nunca rosto.

De cada pessoa detectada usamos duas faixas do corpo:
  - tronco (camisa): 20% a 52% da altura da caixa
  - pernas (calça): 55% a 90% da altura da caixa
A cabeça (topo da caixa) é descartada de propósito. Nada disso é gravado: o vetor vive só
enquanto a pessoa está sendo seguida e some quando o rastreamento termina.

O vetor de cada faixa é um histograma de cor HSV normalizado; a cor "falada" (azul, preto...)
é só para exibir no painel.
"""
from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

BINS = (12, 4, 4)       # H, S, V
FAIXAS = {"camisa": (0.20, 0.52), "calca": (0.55, 0.90)}
LARGURA_UTIL = (0.20, 0.80)  # corta as bordas da caixa (fundo e braços)


@dataclass
class Aparencia:
    camisa: np.ndarray | None
    calca: np.ndarray | None
    cor_camisa: str | None
    cor_calca: str | None
    qualidade: float  # 0..1: quanto da pessoa estava visível e bem iluminada


def _nome_cor(hsv: np.ndarray) -> str | None:
    """Cor dominante por votação de pixels em uma paleta simples."""
    if hsv.size == 0:
        return None
    h = hsv[..., 0].astype(np.int16).ravel()
    s = hsv[..., 1].astype(np.int16).ravel()
    v = hsv[..., 2].astype(np.int16).ravel()
    nomes = np.full(h.shape, "cinza", dtype=object)
    cromatico = (s >= 50) & (v >= 50)
    nomes[v < 50] = "preto"
    nomes[(s < 50) & (v >= 190)] = "branco"
    hc = h[cromatico]
    sub = np.full(hc.shape, "vermelho", dtype=object)
    sub[(hc >= 8) & (hc < 20)] = "laranja"
    sub[(hc >= 20) & (hc < 34)] = "amarelo"
    sub[(hc >= 34) & (hc < 85)] = "verde"
    sub[(hc >= 85) & (hc < 128)] = "azul"
    sub[(hc >= 128) & (hc < 150)] = "roxo"
    sub[(hc >= 150) & (hc < 170)] = "rosa"
    vc = v[cromatico]
    sub[(sub == "laranja") & (vc < 150)] = "marrom"
    nomes[cromatico] = sub
    valores, contagem = np.unique(nomes, return_counts=True)
    return str(valores[int(np.argmax(contagem))])


def _hist(hsv: np.ndarray) -> np.ndarray | None:
    if hsv.shape[0] < 6 or hsv.shape[1] < 4:
        return None
    hst = cv2.calcHist([hsv], [0, 1, 2], None, BINS, [0, 180, 0, 256, 0, 256]).ravel().astype(np.float32)
    total = float(hst.sum())
    return hst / total if total > 0 else None


def extrair(img: np.ndarray, caixa: np.ndarray) -> Aparencia:
    x1, y1, x2, y2 = [int(round(v)) for v in caixa]
    h_img, w_img = img.shape[:2]
    x1, x2 = max(0, x1), min(w_img, x2)
    y1, y2 = max(0, y1), min(h_img, y2)
    w, h = x2 - x1, y2 - y1
    if w < 8 or h < 24:
        return Aparencia(None, None, None, None, 0.0)
    ax1 = x1 + int(w * LARGURA_UTIL[0])
    ax2 = x1 + int(w * LARGURA_UTIL[1])
    feats, cores = {}, {}
    for nome, (a, b) in FAIXAS.items():
        recorte = img[y1 + int(h * a): y1 + int(h * b), ax1:ax2]
        if recorte.size == 0:
            feats[nome], cores[nome] = None, None
            continue
        hsv = cv2.cvtColor(recorte, cv2.COLOR_BGR2HSV)
        feats[nome] = _hist(hsv)
        cores[nome] = _nome_cor(hsv)
    # qualidade: caixas cortadas na borda da imagem ou muito pequenas valem menos
    cortada = (x1 <= 1) or (y1 <= 1) or (x2 >= w_img - 1) or (y2 >= h_img - 1)
    tamanho = min(1.0, h / 160)
    qualidade = tamanho * (0.5 if cortada else 1.0)
    return Aparencia(feats["camisa"], feats["calca"], cores["camisa"], cores["calca"], float(qualidade))


def distancia(a: Aparencia, b: Aparencia) -> float:
    """0 = idênticas, 1 = nada a ver. Usa Bhattacharyya por faixa (camisa pesa mais)."""
    partes, pesos = [], []
    for nome, peso in (("camisa", 0.6), ("calca", 0.4)):
        ha, hb = getattr(a, nome), getattr(b, nome)
        if ha is None or hb is None:
            continue
        partes.append(float(cv2.compareHist(ha, hb, cv2.HISTCMP_BHATTACHARYYA)))
        pesos.append(peso)
    if not partes:
        return 1.0
    return float(np.dot(partes, pesos) / sum(pesos))
