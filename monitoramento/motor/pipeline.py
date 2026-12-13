"""
Liga tudo: câmera -> detector -> rastreador -> pacote pro painel.

Roda numa thread separada do servidor web, então um travamento na IA não derruba a API.
A imagem enviada ao painel é reduzida e comprimida na memória; nada é gravado em disco.
"""
from __future__ import annotations

import os
import threading
import time
import traceback
from collections import deque
from dataclasses import dataclass, field

import cv2
import numpy as np

from .aparencia import extrair
from .banco import Banco
from .camera import Captura
from .detector import Detector
from .rastreador import Entrada, Rastreador


@dataclass
class Pacote:
    numero: int
    jpeg: bytes
    meta: dict


@dataclass
class Metricas:
    fps_ia: float = 0.0
    latencia_ms: float = 0.0
    inferencia_ms: float = 0.0
    quadros_processados: int = 0
    erros: deque = field(default_factory=lambda: deque(maxlen=30))


class Pipeline:
    def __init__(self, cfg: dict, banco: Banco, detector: Detector):
        self.cfg = cfg
        self.banco = banco
        self.detector = detector
        self.rastreador = Rastreador()
        self.captura: Captura | None = None
        self.estado = "parado"     # parado | rodando | pausado
        self.camera_atual = None
        self.sessao_id: int | None = None
        self.metricas = Metricas()
        self.eventos_ao_vivo: deque = deque(maxlen=60)
        self._pacote: Pacote | None = None
        self._trava = threading.Lock()
        self._parar = threading.Event()
        self._thread: threading.Thread | None = None
        self._t0 = time.monotonic()

    # ---- controle -------------------------------------------------------------
    def iniciar(self, indice: int) -> None:
        if self.estado != "parado" and self.camera_atual == indice:
            self.estado = "rodando"
            return
        self.encerrar()
        self.captura = Captura(indice, self.cfg["camera_largura"], self.cfg["camera_altura"])
        self.captura.iniciar()
        self.camera_atual = indice
        cam_id = self.banco.camera(self.cfg["dispositivo_id"], indice, "Câmera integrada" if indice == 0 else f"Câmera {indice}")
        self.sessao_id = self.banco.abrir_sessao(cam_id, self.detector.nome_modelo)
        self.rastreador = Rastreador()
        self.eventos_ao_vivo.clear()
        self._t0 = time.monotonic()
        self.estado = "rodando"
        self._parar.clear()
        self._thread = threading.Thread(target=self._loop, name="pipeline", daemon=True)
        self._thread.start()

    def pausar(self) -> None:
        if self.estado == "rodando":
            self.estado = "pausado"

    def retomar(self) -> None:
        if self.estado == "pausado":
            self.estado = "rodando"

    def encerrar(self) -> None:
        self._parar.set()
        if self._thread:
            self._thread.join(timeout=3)
            self._thread = None
        if self.captura:
            self.captura.encerrar()
            self.captura = None
        if self.sessao_id is not None:
            self.banco.fechar_sessao(self.sessao_id)
            self.sessao_id = None
        self.estado = "parado"
        self.camera_atual = None
        with self._trava:
            self._pacote = None

    def pacote(self) -> Pacote | None:
        with self._trava:
            return self._pacote

    # ---- laço ---------------------------------------------------------------------
    def _loop(self) -> None:
        ultimo_numero = -1
        janela_t, janela_n = time.monotonic(), 0
        conf = float(self.cfg["confianca_pessoa"])
        while not self._parar.is_set():
            q = self.captura.ultimo() if self.captura else None
            if q is None or q.numero == ultimo_numero:
                time.sleep(0.005)
                continue
            ultimo_numero = q.numero
            try:
                img = q.imagem
                h, w = img.shape[:2]
                pessoas = []
                if self.estado == "rodando":
                    t_inf = time.perf_counter()
                    dets = self.detector.detectar(img, conf_min=min(conf, self.rastreador.p.conf_baixa + 0.05))
                    self.metricas.inferencia_ms = (time.perf_counter() - t_inf) * 1000
                    entradas = [Entrada(d.caixa, d.confianca, extrair(img, d.caixa)) for d in dets]
                    t = q.capturado_em - self._t0
                    ativos = self.rastreador.atualizar(entradas, t)
                    self._registrar_eventos()
                    agora_rel = time.monotonic() - self._t0
                    for tr in ativos:
                        b = tr.caixa()
                        pessoas.append({
                            "cliente": tr.cliente,
                            "caixa": [round(float(b[0]) / w, 4), round(float(b[1]) / h, 4), round(float(b[2]) / w, 4), round(float(b[3]) / h, 4)],
                            "confianca": round(tr.confianca, 2),
                            "camisa": tr.cor_camisa,
                            "calca": tr.cor_calca,
                            "na_imagem_s": round(agora_rel - tr.inicio, 1),
                            "recuperacoes": tr.recuperacoes,
                            "trilha": [[round(x / w, 4), round(y / h, 4)] for _, x, y in list(tr.historico)[-25:]],
                        })
                    janela_n += 1
                    agora = time.monotonic()
                    if agora - janela_t >= 1.0:
                        self.metricas.fps_ia = janela_n / (agora - janela_t)
                        janela_t, janela_n = agora, 0
                    self.metricas.quadros_processados += 1
                else:
                    self.metricas.fps_ia = 0.0

                # imagem pro painel (reduzida, só na memória)
                lmax = int(self.cfg["stream_largura_max"])
                saida = img if w <= lmax else cv2.resize(img, (lmax, int(h * lmax / w)), interpolation=cv2.INTER_AREA)
                ok, buf = cv2.imencode(".jpg", saida, [cv2.IMWRITE_JPEG_QUALITY, int(self.cfg["stream_qualidade_jpeg"])])
                if not ok:
                    continue
                self.metricas.latencia_ms = (time.monotonic() - q.capturado_em) * 1000
                meta = {
                    "tipo": "quadro",
                    "numero": q.numero,
                    "largura": w,
                    "altura": h,
                    "estado": self.estado,
                    "fps_camera": round(self.captura.fps, 1) if self.captura else 0,
                    "fps_ia": round(self.metricas.fps_ia, 1),
                    "latencia_ms": round(self.metricas.latencia_ms),
                    "pessoas": pessoas,
                }
                with self._trava:
                    self._pacote = Pacote(q.numero, buf.tobytes(), meta)
            except Exception as e:  # um erro num quadro não derruba o monitoramento
                self.metricas.erros.append({"t": time.time(), "erro": f"{type(e).__name__}: {e}"})
                traceback.print_exc()
                time.sleep(0.1)

    def _registrar_eventos(self) -> None:
        novos = []
        while self.rastreador.eventos:
            novos.append(self.rastreador.eventos.popleft())
        if not novos:
            return
        cores = {tr.cliente: (tr.cor_camisa, tr.cor_calca) for tr in self.rastreador.trilhas if tr.cliente}
        for e in novos:
            quando = time.time()
            c = cores.get(e.cliente, (None, None))
            item = {"t": quando, "tipo": e.tipo, "cliente": e.cliente, "detalhe": e.detalhe}
            self.eventos_ao_vivo.append(item)
            if self.sessao_id is not None:
                self.banco.evento(self.sessao_id, quando, e.tipo, e.cliente, e.detalhe, c[0], c[1])

    # ---- diagnóstico ---------------------------------------------------------------
    def status(self) -> dict:
        cap = self.captura
        return {
            "estado": self.estado,
            "camera": self.camera_atual,
            "camera_status": cap.status if cap else "parada",
            "camera_erro": cap.erro if cap else None,
            "camera_reconexoes": cap.reconexoes if cap else 0,
            "resolucao": f"{cap.resolucao[0]}x{cap.resolucao[1]}" if cap and cap.resolucao else None,
            "fps_camera": round(cap.fps, 1) if cap else 0,
            "fps_ia": round(self.metricas.fps_ia, 1),
            "latencia_ms": round(self.metricas.latencia_ms),
            "inferencia_ms": round(self.metricas.inferencia_ms),
            "pessoas_agora": sum(1 for tr in self.rastreador.trilhas if tr.estado == "ativa"),
            "rastreamento": dict(self.rastreador.estat),
            "erros": list(self.metricas.erros)[-10:],
            "modelo": self.detector.nome_modelo,
            "entrada_modelo": f"{self.detector.tamanho[1]}x{self.detector.tamanho[0]}",
            "processador_ia": "GPU (CUDA)" if self.detector.provedor.startswith("CUDA") else f"CPU ({os.cpu_count()} núcleos)",
        }
