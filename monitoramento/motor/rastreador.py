"""
Rastreador de pessoas: ByteTrack/BoT-SORT simplificado + reconhecimento TEMPORÁRIO por aparência.

Como uma pessoa mantém o mesmo número (Cliente #007):
  1. Previsão de movimento (filtro de Kalman) diz onde cada pessoa deve estar no próximo quadro.
  2. Associação principal: sobreposição da caixa prevista (IoU) + parecença da roupa.
  3. Segunda chance com detecções de confiança baixa (pessoa meio escondida) só por posição.
  4. Pessoa que sumiu (escondida atrás de algo, virou, saiu da imagem) fica "perdida" por alguns
     segundos. Se alguém reaparece num lugar plausível E com roupa parecida, recupera o número.
  5. Se a roupa parecida bate com MAIS de uma pessoa perdida (ex.: duas camisas iguais), o sistema
     NÃO chuta: registra "inconclusivo" e cria um número novo.

Tudo é medido em segundos (não em quadros), porque o FPS varia com o computador.
Nenhuma identidade permanente: quando o rastreamento termina, a aparência é descartada.
"""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import linear_sum_assignment

from .aparencia import Aparencia, distancia


# --------------------------------------------------------------------------------------------
# Filtro de Kalman (x, y centro, a = largura/altura, h altura) com velocidade constante
# --------------------------------------------------------------------------------------------
class Kalman:
    def __init__(self):
        self.F = np.eye(8)
        for i in range(4):
            self.F[i, 4 + i] = 1.0
        self.H = np.eye(4, 8)
        self.w_pos = 1.0 / 20
        self.w_vel = 1.0 / 160

    def iniciar(self, med):
        x = np.r_[med, np.zeros(4)]
        h = med[3]
        d = [2 * self.w_pos * h, 2 * self.w_pos * h, 1e-2, 2 * self.w_pos * h,
             10 * self.w_vel * h, 10 * self.w_vel * h, 1e-5, 10 * self.w_vel * h]
        return x, np.diag(np.square(d))

    def prever(self, x, P, dt_quadros: float = 1.0):
        F = self.F.copy()
        for i in range(4):
            F[i, 4 + i] = dt_quadros
        h = x[3]
        q = [self.w_pos * h, self.w_pos * h, 1e-2, self.w_pos * h, self.w_vel * h, self.w_vel * h, 1e-5, self.w_vel * h]
        Q = np.diag(np.square(q)) * max(1.0, dt_quadros)
        return F @ x, F @ P @ F.T + Q

    def corrigir(self, x, P, med):
        h = x[3]
        R = np.diag(np.square([self.w_pos * h, self.w_pos * h, 1e-1, self.w_pos * h]))
        S = self.H @ P @ self.H.T + R
        K = P @ self.H.T @ np.linalg.inv(S)
        x = x + K @ (med - self.H @ x)
        P = (np.eye(8) - K @ self.H) @ P
        return x, P


def xyxy_para_xyah(b):
    w, h = b[2] - b[0], b[3] - b[1]
    return np.array([b[0] + w / 2, b[1] + h / 2, w / max(h, 1e-6), h], dtype=float)


def xyah_para_xyxy(m):
    w = m[2] * m[3]
    return np.array([m[0] - w / 2, m[1] - m[3] / 2, m[0] + w / 2, m[1] + m[3] / 2], dtype=float)


def iou_matriz(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    if len(a) == 0 or len(b) == 0:
        return np.zeros((len(a), len(b)))
    x1 = np.maximum(a[:, None, 0], b[None, :, 0])
    y1 = np.maximum(a[:, None, 1], b[None, :, 1])
    x2 = np.minimum(a[:, None, 2], b[None, :, 2])
    y2 = np.minimum(a[:, None, 3], b[None, :, 3])
    inter = np.clip(x2 - x1, 0, None) * np.clip(y2 - y1, 0, None)
    aa = (a[:, 2] - a[:, 0]) * (a[:, 3] - a[:, 1])
    ab = (b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1])
    return inter / np.maximum(aa[:, None] + ab[None, :] - inter, 1e-6)


# --------------------------------------------------------------------------------------------
@dataclass
class Entrada:
    caixa: np.ndarray
    confianca: float
    aparencia: Aparencia


@dataclass
class Evento:
    tipo: str          # novo | perdido | recuperado | inconclusivo | encerrado
    t: float
    cliente: int | None
    detalhe: str = ""


@dataclass
class Trilha:
    interno: int
    x: np.ndarray
    P: np.ndarray
    inicio: float
    ultimo_visto: float
    cliente: int | None = None          # número exibido; só depois de confirmada
    acertos: int = 1
    estado: str = "tentativa"           # tentativa | ativa | perdida | removida
    galeria: deque = field(default_factory=lambda: deque(maxlen=12))
    cor_camisa: str | None = None
    cor_calca: str | None = None
    historico: deque = field(default_factory=lambda: deque(maxlen=40))  # (t, cx, pé_y)
    recuperacoes: int = 0
    confianca: float = 0.0
    perda_avisada: bool = False         # só avisa "perdido" se sumir por mais que um piscar

    def caixa(self) -> np.ndarray:
        return xyah_para_xyxy(self.x[:4])

    def dist_aparencia(self, ap: Aparencia) -> float:
        if not self.galeria:
            return 1.0
        return min(distancia(g, ap) for g in self.galeria)


@dataclass
class Parametros:
    conf_alta: float = 0.5
    conf_baixa: float = 0.2
    conf_nova: float = 0.55
    acertos_para_confirmar: int = 3
    tempo_tentativa_s: float = 1.0       # tentativa que some antes disso é descartada (ruído)
    tempo_perda_curta_s: float = 1.0     # até aqui, associação normal por posição prevista
    tempo_perda_max_s: float = 8.0       # depois disso a pessoa é dada como encerrada
    tempo_aviso_perda_s: float = 0.7     # sumiço menor que isso é piscada do detector, sem evento
    iou_min: float = 0.2
    custo_max: float = 0.75
    aparencia_recuperar: float = 0.30    # distância máxima de roupa para recuperar um número
    margem_ambiguidade: float = 0.08     # a melhor opção precisa ganhar da 2ª por pelo menos isso
    velocidade_max_alturas_s: float = 2.5  # quanto uma pessoa anda por segundo, em "alturas de corpo"
    fps_ref: float = 15.0                # só para escalar a previsão do Kalman


class Rastreador:
    def __init__(self, p: Parametros | None = None):
        self.p = p or Parametros()
        self.kf = Kalman()
        self.trilhas: list[Trilha] = []
        self._prox_interno = 1
        self._prox_cliente = 1
        self._t_ant: float | None = None
        self.eventos: deque[Evento] = deque(maxlen=500)
        self.estat = {"confirmadas": 0, "perdidas": 0, "recuperadas": 0, "inconclusivas": 0, "descartadas": 0}

    # ------------------------------------------------------------------------------------------
    def _evento(self, tipo, t, cliente, detalhe=""):
        self.eventos.append(Evento(tipo, t, cliente, detalhe))

    def _aprender(self, tr: Trilha, e: Entrada, outras: np.ndarray):
        """Guarda a roupa na galeria só quando a imagem é boa e a pessoa não está grudada em outra."""
        ap = e.aparencia
        if ap.camisa is None and ap.calca is None:
            return
        if e.confianca < self.p.conf_alta or ap.qualidade < 0.4:
            return
        if len(outras) and float(np.max(iou_matriz(e.caixa[None], outras))) > 0.25:
            return
        tr.galeria.append(ap)
        tr.cor_camisa = ap.cor_camisa or tr.cor_camisa
        tr.cor_calca = ap.cor_calca or tr.cor_calca

    def _atualizar(self, tr: Trilha, e: Entrada, t: float, outras: np.ndarray):
        tr.x, tr.P = self.kf.corrigir(tr.x, tr.P, xyxy_para_xyah(e.caixa))
        tr.ultimo_visto = t
        tr.acertos += 1
        tr.confianca = e.confianca
        b = e.caixa
        tr.historico.append((t, float((b[0] + b[2]) / 2), float(b[3])))
        self._aprender(tr, e, outras)
        if tr.estado == "perdida":
            tr.estado = "ativa"
            if tr.perda_avisada:
                tr.recuperacoes += 1
                self.estat["recuperadas"] += 1
                self._evento("recuperado", t, tr.cliente, "voltou perto de onde sumiu")
            tr.perda_avisada = False
        if tr.estado == "tentativa" and tr.acertos >= self.p.acertos_para_confirmar:
            tr.estado = "ativa"
            tr.cliente = self._prox_cliente
            self._prox_cliente += 1
            self.estat["confirmadas"] += 1
            self._evento("novo", t, tr.cliente)

    def _nova(self, e: Entrada, t: float, outras: np.ndarray) -> Trilha:
        x, P = self.kf.iniciar(xyxy_para_xyah(e.caixa))
        tr = Trilha(self._prox_interno, x, P, t, t, confianca=e.confianca)
        self._prox_interno += 1
        b = e.caixa
        tr.historico.append((t, float((b[0] + b[2]) / 2), float(b[3])))
        self._aprender(tr, e, outras)
        self.trilhas.append(tr)
        return tr

    @staticmethod
    def _casar(custo: np.ndarray, limite: float):
        if custo.size == 0:
            return [], list(range(custo.shape[0])), list(range(custo.shape[1]))
        c = np.where(np.isfinite(custo), custo, 1e6)
        li, co = linear_sum_assignment(c)
        pares = [(i, j) for i, j in zip(li, co) if c[i, j] <= limite]
        usados_l = {i for i, _ in pares}
        usados_c = {j for _, j in pares}
        return pares, [i for i in range(custo.shape[0]) if i not in usados_l], [j for j in range(custo.shape[1]) if j not in usados_c]

    # ------------------------------------------------------------------------------------------
    def atualizar(self, entradas: list[Entrada], t: float) -> list[Trilha]:
        p = self.p
        dt = 0.0 if self._t_ant is None else max(0.0, t - self._t_ant)
        self._t_ant = t
        passos = max(1.0, dt * p.fps_ref)

        for tr in self.trilhas:
            tr.x, tr.P = self.kf.prever(tr.x, tr.P, passos)
            if tr.x[3] < 1:
                tr.x[3] = 1

        altas = [e for e in entradas if e.confianca >= p.conf_alta]
        baixas = [e for e in entradas if p.conf_baixa <= e.confianca < p.conf_alta]
        caixas_altas = np.array([e.caixa for e in altas]) if altas else np.zeros((0, 4))

        # 1) trilhas ativas/tentativas e perdidas há pouco  x  detecções fortes
        cand = [tr for tr in self.trilhas if tr.estado in ("ativa", "tentativa") or (tr.estado == "perdida" and t - tr.ultimo_visto <= p.tempo_perda_curta_s)]
        caixas_tr = np.array([tr.caixa() for tr in cand]) if cand else np.zeros((0, 4))
        iou = iou_matriz(caixas_tr, caixas_altas)
        custo = np.full(iou.shape, np.inf)
        for i, tr in enumerate(cand):
            for j, e in enumerate(altas):
                if iou[i, j] < p.iou_min:
                    continue
                d_ap = tr.dist_aparencia(e.aparencia) if tr.galeria else 0.5
                custo[i, j] = 0.75 * (1 - iou[i, j]) + 0.25 * d_ap
        pares, sobra_tr, sobra_alta = self._casar(custo, p.custo_max)
        for i, j in pares:
            outras = np.delete(caixas_altas, j, axis=0)
            self._atualizar(cand[i], altas[j], t, outras)

        # 2) segunda chance: o que sobrou de trilhas ativas  x  detecções fracas (só posição)
        resto = [cand[i] for i in sobra_tr if cand[i].estado == "ativa"]
        if resto and baixas:
            iou2 = iou_matriz(np.array([tr.caixa() for tr in resto]), np.array([e.caixa for e in baixas]))
            custo2 = np.where(iou2 >= 0.4, 1 - iou2, np.inf)
            pares2, _, _ = self._casar(custo2, 0.6)
            for i, j in pares2:
                self._atualizar(resto[i], baixas[j], t, caixas_altas)

        vistas = {tr.interno for tr in self.trilhas if tr.ultimo_visto == t}

        # 3) recuperação por aparência: detecções fortes sem dono  x  pessoas perdidas
        sem_dono = [altas[j] for j in sobra_alta]
        perdidas = [tr for tr in self.trilhas if tr.estado == "perdida" and tr.cliente is not None and tr.interno not in vistas]
        novas: list[Entrada] = []
        for e in sorted(sem_dono, key=lambda e: -e.confianca):
            if not perdidas:
                novas.append(e)
                continue
            opcoes = []
            for tr in perdidas:
                if not tr.galeria:
                    continue
                tempo = max(t - tr.ultimo_visto, 0.05)
                ult = tr.historico[-1]
                altura = max(tr.x[3], 1.0)
                cx, pe = float((e.caixa[0] + e.caixa[2]) / 2), float(e.caixa[3])
                desloc = float(np.hypot(cx - ult[1], pe - ult[2]))
                if desloc > p.velocidade_max_alturas_s * altura * tempo + 0.5 * altura:
                    continue  # longe demais para ser a mesma pessoa nesse tempo
                opcoes.append((tr.dist_aparencia(e.aparencia), tr))
            opcoes.sort(key=lambda o: o[0])
            boas = [o for o in opcoes if o[0] <= p.aparencia_recuperar]
            if len(boas) == 1 or (len(boas) > 1 and boas[1][0] - boas[0][0] >= p.margem_ambiguidade):
                d, tr = boas[0]
                tr.x, tr.P = self.kf.iniciar(xyxy_para_xyah(e.caixa))
                tr.perda_avisada = False          # evento próprio abaixo (com o motivo)
                self._atualizar(tr, e, t, caixas_altas)
                tr.recuperacoes += 1
                self.estat["recuperadas"] += 1
                perdidas.remove(tr)
                self._evento("recuperado", t, tr.cliente, f"roupa parecida (distância {d:.2f})")
            else:
                if len(boas) > 1:
                    self.estat["inconclusivas"] += 1
                    nums = ", ".join(f"#{o[1].cliente:03d}" for o in boas[:3])
                    self._evento("inconclusivo", t, None, f"pessoa reapareceu parecida com {nums}; número novo para não confundir")
                novas.append(e)

        # 4) detecções fortes que ninguém reivindicou viram tentativas
        for e in novas:
            if e.confianca >= p.conf_nova:
                self._nova(e, t, caixas_altas)

        # 5) estados e limpeza
        for tr in self.trilhas:
            if tr.ultimo_visto == t:
                continue
            sumida = t - tr.ultimo_visto
            if tr.estado == "tentativa" and sumida > 0:
                if t - tr.inicio > p.tempo_tentativa_s or sumida > 0.5:
                    tr.estado = "removida"
                    self.estat["descartadas"] += 1
            elif tr.estado == "ativa":
                tr.estado = "perdida"
            if tr.estado == "perdida" and not tr.perda_avisada and sumida >= p.tempo_aviso_perda_s:
                tr.perda_avisada = True
                self.estat["perdidas"] += 1
                self._evento("perdido", t, tr.cliente, "saiu da imagem ou ficou escondida")
            if tr.estado == "perdida" and sumida > p.tempo_perda_max_s:
                tr.estado = "removida"
                self._evento("encerrado", t, tr.cliente, f"não voltou em {int(p.tempo_perda_max_s)} s")
        self.trilhas = [tr for tr in self.trilhas if tr.estado != "removida"]
        return [tr for tr in self.trilhas if tr.estado == "ativa" and tr.ultimo_visto == t]

    def reiniciar_numeracao(self):
        self.trilhas.clear()
        self._prox_cliente = 1
        self._t_ant = None
