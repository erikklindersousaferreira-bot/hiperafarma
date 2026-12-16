"""
Detector de pessoas (e, nas próximas etapas, objetos) com YOLOX em ONNX Runtime.

Licenças (uso comercial liberado): YOLOX = Apache-2.0 (Megvii), ONNX Runtime = MIT.
Roda na CPU; se um dia houver GPU NVIDIA com onnxruntime-gpu, usa CUDA automaticamente.

Classes COCO úteis nas próximas etapas: 0 pessoa, 24 mochila, 26 bolsa, 28 mala.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

PESSOA = 0
# sinais de compra (etapa 7). Sacola de mão costuma sair como "bolsa" (26) ou "mala" (28) no modelo genérico.
CLASSES_OBJETOS = {24: "mochila", 26: "sacola/bolsa", 28: "sacola/bolsa"}


@dataclass
class Deteccao:
    caixa: np.ndarray   # x1, y1, x2, y2 em pixels do quadro original
    confianca: float
    classe: int


class Detector:
    def __init__(self, caminho_modelo: Path, threads: int | None = None):
        if not caminho_modelo.exists():
            raise FileNotFoundError(f"Modelo não encontrado: {caminho_modelo}. Rode baixar_modelo.py.")
        opcoes = ort.SessionOptions()
        opcoes.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        # Poucas threads rendem mais: em processador de notebook (núcleos rápidos + econômicos),
        # usar todos os núcleos faz a IA esperar pelos núcleos lentos e fica MUITO mais devagar.
        opcoes.intra_op_num_threads = threads or max(1, min(4, (os.cpu_count() or 2) // 2))
        opcoes.inter_op_num_threads = 1
        opcoes.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        provedores = [p for p in ("CUDAExecutionProvider", "CPUExecutionProvider") if p in ort.get_available_providers()]
        self.sessao = ort.InferenceSession(str(caminho_modelo), opcoes, providers=provedores)
        self.provedor = self.sessao.get_providers()[0]
        entrada = self.sessao.get_inputs()[0]
        self.nome_entrada = entrada.name
        self.tamanho = (int(entrada.shape[2]), int(entrada.shape[3]))  # (h, w)
        self.nome_modelo = caminho_modelo.stem
        self._grades = self._montar_grades()

    def _montar_grades(self):
        grades, passos = [], []
        h, w = self.tamanho
        for s in (8, 16, 32):
            xv, yv = np.meshgrid(np.arange(w // s), np.arange(h // s))
            g = np.stack((xv, yv), 2).reshape(1, -1, 2)
            grades.append(g)
            passos.append(np.full((*g.shape[:2], 1), s))
        return np.concatenate(grades, 1).astype(np.float32), np.concatenate(passos, 1).astype(np.float32)

    def _preparar(self, img: np.ndarray):
        h, w = self.tamanho
        r = min(h / img.shape[0], w / img.shape[1])
        nw, nh = int(img.shape[1] * r), int(img.shape[0] * r)
        tela = np.full((h, w, 3), 114, dtype=np.uint8)
        tela[:nh, :nw] = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
        return np.ascontiguousarray(tela.transpose(2, 0, 1)[None], dtype=np.float32), r

    def detectar(self, img: np.ndarray, conf_min: float = 0.3, classes=(PESSOA,)) -> list[Deteccao]:
        entrada, r = self._preparar(img)
        saida = self.sessao.run(None, {self.nome_entrada: entrada})[0][0]
        grades, passos = self._grades
        saida[:, :2] = (saida[:, :2] + grades[0]) * passos[0]
        saida[:, 2:4] = np.exp(saida[:, 2:4]) * passos[0]

        caixas = saida[:, :4]
        pontos = saida[:, 4:5] * saida[:, 5:]
        resultado: list[Deteccao] = []
        for c in classes:
            sc = pontos[:, c]
            m = sc >= conf_min
            if not np.any(m):
                continue
            b = caixas[m]
            s = sc[m]
            xyxy = np.stack([b[:, 0] - b[:, 2] / 2, b[:, 1] - b[:, 3] / 2, b[:, 0] + b[:, 2] / 2, b[:, 1] + b[:, 3] / 2], 1) / r
            xywh = np.stack([xyxy[:, 0], xyxy[:, 1], xyxy[:, 2] - xyxy[:, 0], xyxy[:, 3] - xyxy[:, 1]], 1)
            idx = cv2.dnn.NMSBoxes(xywh.tolist(), s.tolist(), conf_min, 0.45)
            for i in np.array(idx).reshape(-1):
                bx = xyxy[i].copy()
                bx[[0, 2]] = np.clip(bx[[0, 2]], 0, img.shape[1] - 1)
                bx[[1, 3]] = np.clip(bx[[1, 3]], 0, img.shape[0] - 1)
                if bx[2] - bx[0] < 4 or bx[3] - bx[1] < 8:
                    continue
                resultado.append(Deteccao(bx, float(s[i]), c))
        return resultado
