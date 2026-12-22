"""
Liga tudo: câmera -> detector -> rastreador -> zonas/visitas -> pacote pro painel.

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

from .analise import Analise
from .aparencia import extrair
from .banco import Banco
from .camera import Captura
from .detector import CLASSES_OBJETOS, PESSOA, Detector
from .rastreador import Entrada, Rastreador
from .zonas import Zona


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
    def __init__(self, cfg: dict, banco: Banco, detector: Detector, detector_zoom: Detector | None = None):
        self.cfg = cfg
        self.banco = banco
        self.detector = detector
        # "olhar de perto": modelo maior rodando só no recorte de cada cliente, pra achar sacola na mão
        self.detector_zoom = detector_zoom
        self._zoom: dict[int, tuple[float, list]] = {}     # cliente -> (quando olhou, objetos achados)
        self.zoom_ms = 0.0
        self._gravacao: dict | None = None   # teste de diagnóstico (só números, nunca imagem)
        self.ultima_gravacao: str | None = None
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
        self._parede0 = time.time()
        self.camera_id: str | None = None
        self.analise = self._nova_analise()
        self._visto: dict[int, float] = {}

    def _nova_analise(self) -> Analise:
        def registrar(_tipo, visita):
            if self.sessao_id is not None:
                self.banco.salvar_visita(self.sessao_id, visita)
        return Analise(self.cfg, registrar=registrar)   # mesma config: mudanças valem na hora

    def _parede(self, t_rel: float) -> float:
        return self._parede0 + t_rel

    # ---- zonas e atendentes -------------------------------------------------------
    def aplicar_zonas(self, zonas: list[dict]) -> None:
        self.analise.zonas.definir([Zona(z["id"], z["tipo"], z["nome"], z.get("cor") or "#888", z["pontos"],
                                         bool(z.get("ativa", True)), int(z.get("lado_dentro", 1))) for z in zonas])

    def aplicar_config_atendentes(self) -> None:
        self.analise.cfg.update({"uniforme_cores": self.cfg.get("uniforme_cores", []), "balcao_min_s": self.cfg.get("balcao_min_s", 20)})

    # ---- controle -------------------------------------------------------------
    def iniciar(self, chave: str, fonte, nome: str) -> None:
        """chave: "0".."9" (webcam) ou "rede-xxxx"; fonte: índice da webcam ou URL rtsp://"""
        if self.estado != "parado" and self.camera_atual == chave:
            self.estado = "rodando"
            return
        self.encerrar()
        self.captura = Captura(fonte, self.cfg["camera_largura"], self.cfg["camera_altura"])
        self.captura.iniciar()
        self.camera_atual = chave
        self.camera_nome = nome
        cam_id = self.banco.camera(self.cfg["dispositivo_id"], chave, nome)
        self.camera_id = cam_id
        self.sessao_id = self.banco.abrir_sessao(cam_id, self.detector.nome_modelo)
        self.rastreador = Rastreador()
        self.analise = self._nova_analise()
        self.aplicar_zonas(self.banco.zonas(cam_id))
        self._visto = {}
        self.eventos_ao_vivo.clear()
        self._t0 = time.monotonic()
        self._parede0 = time.time()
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
            self.banco.fechar_visitas_abertas(self.sessao_id)
            self.banco.fechar_sessao(self.sessao_id)
            self.sessao_id = None
        self.estado = "parado"
        self.camera_atual = None
        self.camera_nome = None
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
                    todas = self.detector.detectar(img, conf_min=min(conf, self.rastreador.p.conf_baixa + 0.05),
                                                   classes=(PESSOA, *CLASSES_OBJETOS))
                    self.metricas.inferencia_ms = (time.perf_counter() - t_inf) * 1000
                    dets = [d for d in todas if d.classe == PESSOA]
                    conf_obj = float(self.cfg.get("confianca_objeto", 0.3))
                    objetos = [{"nome": CLASSES_OBJETOS[d.classe], "confianca": round(float(d.confianca), 2),
                                "caixa": (float(d.caixa[0]) / w, float(d.caixa[1]) / h, float(d.caixa[2]) / w, float(d.caixa[3]) / h)}
                               for d in todas if d.classe in CLASSES_OBJETOS and d.confianca >= conf_obj]
                    z = self.analise.zonas
                    # áreas "ignorar" (TV, cartaz, espelho, rua): a pessoa nem entra no rastreamento
                    dets = [d for d in dets if not z.ignorado(((d.caixa[0] + d.caixa[2]) / 2 / w, d.caixa[3] / h))]
                    entradas = [Entrada(d.caixa, d.confianca, extrair(img, d.caixa)) for d in dets]
                    t = q.capturado_em - self._t0
                    ativos = self.rastreador.atualizar(entradas, t)
                    agora_p = self._parede(t)
                    if self.detector_zoom is not None:
                        objetos = objetos + self._olhar_de_perto(img, ativos, w, h, agora_p)
                    self.analise.atualizar([{
                        "cliente": tr.cliente,
                        "pe": ((float(tr.caixa()[0]) + float(tr.caixa()[2])) / 2 / w, float(tr.caixa()[3]) / h),
                        "caixa": (float(tr.caixa()[0]) / w, float(tr.caixa()[1]) / h, float(tr.caixa()[2]) / w, float(tr.caixa()[3]) / h),
                        "camisa": tr.cor_camisa,
                        # primeiros pontos da trilha (antes de ganhar número): de onde a pessoa veio
                        "origem": [(x / w, y / h) for _, x, y in list(tr.historico)[:6]],
                    } for tr in ativos], w, h, agora_p, objetos)
                    for tr in ativos:
                        self._visto[tr.cliente] = agora_p
                    self._registrar_eventos()
                    if self._gravacao is not None:
                        self._gravar_quadro(agora_p, w, h, ativos, objetos)
                    agora_rel = time.monotonic() - self._t0
                    for tr in ativos:
                        b = tr.caixa()
                        ep = self.analise.estado_pessoa(tr.cliente)
                        pessoas.append({
                            "cliente": tr.cliente,
                            "caixa": [round(float(b[0]) / w, 4), round(float(b[1]) / h, 4), round(float(b[2]) / w, 4), round(float(b[3]) / h, 4)],
                            "confianca": round(tr.confianca, 2),
                            "camisa": tr.cor_camisa,
                            "calca": tr.cor_calca,
                            "na_imagem_s": round(agora_rel - tr.inicio, 1),
                            "recuperacoes": tr.recuperacoes,
                            "trilha": [[round(x / w, 4), round(y / h, 4)] for _, x, y in list(tr.historico)[-25:]],
                            "atendente": ep.get("atendente", False),
                            "motivo_atendente": ep.get("motivo_atendente", ""),
                            "zonas": ep.get("zonas", []),
                            "na_loja": ep.get("na_loja", False),
                            "objeto": ep.get("objeto"),
                            "atendido": ep.get("atendido", False),
                        })
                    self._objetos_quadro = [{**o, "caixa": [round(v, 4) for v in o["caixa"]]} for o in objetos]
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
                    "objetos": getattr(self, "_objetos_quadro", []) if self.estado == "rodando" else [],
                    "contadores": self.analise.contadores(),
                    "zonas": [{"id": zz.id, "tipo": zz.tipo, "nome": zz.nome, "cor": zz.cor, "pontos": zz.pontos,
                               "lado_dentro": zz.lado_dentro} for zz in self.analise.zonas.zonas if zz.ativa],
                }
                with self._trava:
                    self._pacote = Pacote(q.numero, buf.tobytes(), meta)
            except Exception as e:  # um erro num quadro não derruba o monitoramento
                self.metricas.erros.append({"t": time.time(), "erro": f"{type(e).__name__}: {e}"})
                traceback.print_exc()
                time.sleep(0.1)

    def _olhar_de_perto(self, img, ativos, w: int, h: int, agora: float) -> list[dict]:
        """Recorta a pessoa (com folga dos lados, onde fica a mão) e roda o modelo maior só ali.
        No quadro inteiro a sacola é pequena demais; no recorte ela fica grande e o modelo acha.
        Um cliente por quadro, cada um no máximo a cada `zoom_intervalo_s`."""
        intervalo = float(self.cfg.get("zoom_intervalo_s", 0.6))
        conf = float(self.cfg.get("confianca_objeto_zoom", 0.35))
        vivos = {tr.cliente for tr in ativos}
        self._zoom = {k: v for k, v in self._zoom.items() if k in vivos}
        candidatos = []
        for tr in ativos:
            p = self.analise.pessoas.get(tr.cliente)
            if p is not None and p.atendente:
                continue
            ult = self._zoom.get(tr.cliente, (0.0, []))[0]
            # no caixa, no atendimento e na porta é onde a sacola importa: olha mais vezes
            importante = p is not None and (p.na_porta or bool(p.zonas_agora & {"caixa", "atendimento"}))
            if agora - ult >= (intervalo * 0.6 if importante else intervalo):
                candidatos.append((ult, tr))
        if candidatos:
            _ult, tr = min(candidatos, key=lambda x: x[0])
            x1, y1, x2, y2 = [float(v) for v in tr.caixa()]
            bw, bh = x2 - x1, y2 - y1
            cx1, cy1 = int(max(0, x1 - 0.45 * bw)), int(max(0, y1 - 0.2 * bh))   # mão levantada também
            cx2, cy2 = int(min(w, x2 + 0.45 * bw)), int(min(h, y2 + 0.08 * bh))
            achados = []
            if cx2 - cx1 >= 40 and cy2 - cy1 >= 60:
                t0 = time.perf_counter()
                dets = self.detector_zoom.detectar(img[cy1:cy2, cx1:cx2], conf_min=conf, classes=tuple(CLASSES_OBJETOS))
                self.zoom_ms = (time.perf_counter() - t0) * 1000
                for d in dets:
                    ox1, oy1, ox2, oy2 = (float(d.caixa[0]) + cx1, float(d.caixa[1]) + cy1,
                                          float(d.caixa[2]) + cx1, float(d.caixa[3]) + cy1)
                    if (ox2 - ox1) * (oy2 - oy1) > 0.7 * bw * bh:
                        continue  # "objeto" do tamanho da pessoa: é a própria pessoa/cadeira
                    achados.append({"nome": CLASSES_OBJETOS[d.classe], "confianca": round(float(d.confianca), 2), "zoom": True,
                                    "caixa": (ox1 / w, oy1 / h, ox2 / w, oy2 / h)})
            self._zoom[tr.cliente] = (agora, achados)
        # resultados recentes de todos (valem até a próxima olhada)
        saida = []
        for t_olhou, objs in self._zoom.values():
            if agora - t_olhou <= max(1.0, 2.5 * intervalo):
                saida.extend(objs)
        return saida

    # ---- teste de diagnóstico ----------------------------------------------------------
    def gravar_teste(self, segundos: int) -> None:
        """Guarda, por alguns segundos, o que a IA viu em NÚMEROS (posições, zonas, eventos).
        Nenhuma imagem é salva. Serve pra reproduzir o problema e ajustar as regras."""
        self._gravacao = {"inicio": time.time(), "ate": time.time() + segundos, "quadros": [], "eventos": []}

    def _gravar_quadro(self, agora, w, h, ativos, objetos) -> None:
        g = self._gravacao
        pessoas = []
        for tr in ativos:
            b = tr.caixa()
            ep = self.analise.estado_pessoa(tr.cliente)
            p = self.analise.pessoas.get(tr.cliente)
            pessoas.append({"cliente": tr.cliente, "conf": round(float(tr.confianca), 2),
                            "caixa": [round(float(b[0]) / w, 4), round(float(b[1]) / h, 4), round(float(b[2]) / w, 4), round(float(b[3]) / h, 4)],
                            "atendente": ep.get("atendente"), "zonas": ep.get("zonas"), "na_loja": ep.get("na_loja"),
                            "objeto": ep.get("objeto"), "na_porta": getattr(p, "na_porta", None),
                            "nasceu_na_porta": getattr(p, "nasceu_na_porta", None), "esteve_dentro": getattr(p, "esteve_dentro", None),
                            "camisa": tr.cor_camisa})
        g["quadros"].append({"t": round(agora, 3), "w": w, "h": h, "pessoas": pessoas,
                             "objetos": [{**o, "caixa": [round(float(v), 4) for v in o["caixa"]]} for o in objetos]})
        if time.time() >= g["ate"]:
            self._salvar_gravacao()

    def _salvar_gravacao(self) -> None:
        import json
        from .config import DADOS
        g, self._gravacao = self._gravacao, None
        if not g:
            return
        g["eventos"] = [e for e in self.eventos_ao_vivo if e["t"] >= g["inicio"] - 1]
        g["zonas"] = [{"tipo": z.tipo, "nome": z.nome, "pontos": z.pontos, "lado_dentro": z.lado_dentro, "ativa": z.ativa}
                      for z in self.analise.zonas.zonas]
        chaves = ("modelo", "modelo_zoom", "confianca_pessoa", "confianca_objeto", "confianca_objeto_zoom", "balcao_min_s",
                  "uniforme_cores", "venda_caixa_min_s", "interacao_min_s")
        g["config"] = {k: self.cfg.get(k) for k in chaves}
        g["status"] = {k: v for k, v in self.status().items() if k not in ("erros",)}
        g["contadores"] = self.analise.contadores()
        nome = time.strftime("diagnostico-%Y%m%d-%H%M%S.json")
        DADOS.mkdir(parents=True, exist_ok=True)
        (DADOS / nome).write_text(json.dumps(g, ensure_ascii=False), encoding="utf-8")
        self.ultima_gravacao = nome

    def _registrar_eventos(self) -> None:
        novos = []
        while self.rastreador.eventos:
            novos.append(self.rastreador.eventos.popleft())
        if not novos:
            self._drenar_analise()
            return
        cores = {tr.cliente: (tr.cor_camisa, tr.cor_calca) for tr in self.rastreador.trilhas if tr.cliente}
        for e in novos:
            if e.tipo == "encerrado" and e.cliente is not None:
                self.analise.encerrar_pessoa(e.cliente, self._visto.pop(e.cliente, self._parede(e.t)))
            quando = time.time()
            c = cores.get(e.cliente, (None, None))
            item = {"t": quando, "tipo": e.tipo, "cliente": e.cliente, "detalhe": e.detalhe}
            self.eventos_ao_vivo.append(item)
            if self.sessao_id is not None:
                self.banco.evento(self.sessao_id, quando, e.tipo, e.cliente, e.detalhe, c[0], c[1])
        self._drenar_analise()

    def _drenar_analise(self) -> None:
        while self.analise.eventos:
            e = self.analise.eventos.popleft()
            self.eventos_ao_vivo.append(e)
            if self.sessao_id is not None:
                self.banco.evento(self.sessao_id, e["t"], e["tipo"], e["cliente"], e["detalhe"])

    # ---- diagnóstico ---------------------------------------------------------------
    def status(self) -> dict:
        cap = self.captura
        return {
            "estado": self.estado,
            "camera": self.camera_atual,
            "camera_nome": getattr(self, "camera_nome", None),
            "camera_status": cap.status if cap else "parada",
            "camera_erro": cap.erro if cap else None,
            "camera_reconexoes": cap.reconexoes if cap else 0,
            "resolucao": f"{cap.resolucao[0]}x{cap.resolucao[1]}" if cap and cap.resolucao else None,
            "fps_camera": round(cap.fps, 1) if cap else 0,
            "fps_ia": round(self.metricas.fps_ia, 1),
            "latencia_ms": round(self.metricas.latencia_ms),
            "inferencia_ms": round(self.metricas.inferencia_ms),
            "zoom_ms": round(self.zoom_ms) if self.detector_zoom is not None else None,
            "gravando_restante_s": max(0, round(self._gravacao["ate"] - time.time())) if self._gravacao else None,
            "ultima_gravacao": self.ultima_gravacao,
            "modelo_zoom": self.detector_zoom.nome_modelo if self.detector_zoom is not None else None,
            "pessoas_agora": sum(1 for tr in self.rastreador.trilhas if tr.estado == "ativa"),
            "rastreamento": dict(self.rastreador.estat),
            "zonas_ativas": sum(1 for z in self.analise.zonas.zonas if z.ativa),
            "erros": list(self.metricas.erros)[-10:],
            "modelo": self.detector.nome_modelo,
            "entrada_modelo": f"{self.detector.tamanho[1]}x{self.detector.tamanho[0]}",
            "processador_ia": "GPU (CUDA)" if self.detector.provedor.startswith("CUDA") else f"CPU ({os.cpu_count()} núcleos)",
        }
