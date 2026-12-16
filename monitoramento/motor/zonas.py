"""
Zonas marcadas sobre a imagem da câmera (coordenadas de 0 a 1, valem pra qualquer resolução).

Tipos:
  porta        linha virtual; "lado_dentro" diz qual lado é a loja (+1 ou -1)
  caixa        área do caixa
  atendimento  área de atendimento (balcão do lado do cliente)
  fila         área de espera
  balcao       área dos atendentes (atrás do balcão) — usada para reconhecer funcionários
  ignorar      área que a IA desconsidera (TV, cartaz com gente, espelho, rua)

A posição de uma pessoa é o PÉ (meio da base da caixa): é o que diz em que lugar do chão ela está.
Tolerâncias (pra ninguém "piscar" na borda e gerar evento repetido):
  - área: precisa ficar dentro por ENTRAR_S para contar entrada e fora por SAIR_S para contar saída;
  - linha: o pé precisa estar a uma distância mínima da linha dos DOIS lados para valer a travessia,
    e a mesma travessia na mesma direção não conta de novo antes de REPETIR_S.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

TIPOS_AREA = ("caixa", "atendimento", "fila", "balcao", "ignorar", "porta_area")
TIPOS = ("porta",) + TIPOS_AREA

ENTRAR_S = 0.6
SAIR_S = 1.0
MARGEM_LINHA = 0.025   # fração da diagonal da imagem
REPETIR_S = 3.0


@dataclass
class Zona:
    id: str
    tipo: str
    nome: str
    cor: str
    pontos: list            # [[x, y], ...] normalizados
    ativa: bool = True
    lado_dentro: int = 1    # só para "porta"


def dentro_poligono(pt, pontos) -> bool:
    x, y = pt
    dentro = False
    n = len(pontos)
    j = n - 1
    for i in range(n):
        xi, yi = pontos[i]
        xj, yj = pontos[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-12) + xi:
            dentro = not dentro
        j = i
    return dentro


def lado_da_linha(pt, a, b, w: float, h: float) -> tuple[float, float]:
    """(distância com sinal em pixels, posição ao longo do segmento 0..1)"""
    ax, ay, bx, by = a[0] * w, a[1] * h, b[0] * w, b[1] * h
    px, py = pt[0] * w, pt[1] * h
    dx, dy = bx - ax, by - ay
    comp = float(np.hypot(dx, dy)) or 1e-6
    d = (dx * (py - ay) - dy * (px - ax)) / comp
    t = ((px - ax) * dx + (py - ay) * dy) / (comp * comp)
    return d, t


@dataclass
class _EstadoArea:
    dentro: bool = False
    desde: float | None = None       # início do "candidato" a mudar de estado
    entrou_em: float | None = None


@dataclass
class _EstadoLinha:
    lado: int = 0                    # -1 / +1 / 0 (ainda não decidido)
    ultima: dict = field(default_factory=dict)   # direção -> t


@dataclass
class Ocorrencia:
    tipo: str          # entrada | saida | chegou | saiu
    zona: Zona
    t: float
    duracao: float | None = None


class MotorZonas:
    """Acompanha, por pessoa, em que área ela está e se atravessou alguma porta."""

    def __init__(self):
        self.zonas: list[Zona] = []
        self._areas: dict[tuple[int, str], _EstadoArea] = {}
        self._linhas: dict[tuple[int, str], _EstadoLinha] = {}

    def definir(self, zonas: list[Zona]) -> None:
        self.zonas = zonas
        validos = {z.id for z in zonas}
        self._areas = {k: v for k, v in self._areas.items() if k[1] in validos}
        self._linhas = {k: v for k, v in self._linhas.items() if k[1] in validos}

    def ignorado(self, pe) -> bool:
        return any(z.ativa and z.tipo == "ignorar" and dentro_poligono(pe, z.pontos) for z in self.zonas)

    def esquecer(self, pessoa: int, visto_por_ultimo: float) -> list[Ocorrencia]:
        """Pessoa encerrada: fecha as áreas em que ela estava, até a última vez que foi vista
        (sem inventar saída pela porta)."""
        out = []
        for (p, zid), st in list(self._areas.items()):
            if p == pessoa:
                if st.dentro and st.entrou_em is not None:
                    z = next((z for z in self.zonas if z.id == zid), None)
                    if z:
                        out.append(Ocorrencia("saiu", z, visto_por_ultimo, max(0.0, visto_por_ultimo - st.entrou_em)))
                del self._areas[(p, zid)]
        for k in [k for k in self._linhas if k[0] == pessoa]:
            del self._linhas[k]
        return out

    def atualizar(self, pessoa: int, pe, t: float, w: float, h: float) -> list[Ocorrencia]:
        out: list[Ocorrencia] = []
        margem = MARGEM_LINHA * float(np.hypot(w, h))
        for z in self.zonas:
            if not z.ativa or len(z.pontos) < 2:
                continue
            if z.tipo == "porta":
                d, pos = lado_da_linha(pe, z.pontos[0], z.pontos[1], w, h)
                st = self._linhas.setdefault((pessoa, z.id), _EstadoLinha())
                if abs(d) < margem or not (-0.15 <= pos <= 1.15):
                    continue  # perto demais da linha ou longe da porta: não decide nada
                lado = 1 if d > 0 else -1
                if st.lado == 0:
                    st.lado = lado
                elif lado != st.lado:
                    direcao = "entrada" if lado == z.lado_dentro else "saida"
                    st.lado = lado
                    if t - st.ultima.get(direcao, -1e9) >= REPETIR_S:
                        st.ultima[direcao] = t
                        out.append(Ocorrencia(direcao, z, t))
            elif z.tipo in ("caixa", "atendimento", "fila", "balcao") and len(z.pontos) >= 3:
                agora_dentro = dentro_poligono(pe, z.pontos)
                st = self._areas.setdefault((pessoa, z.id), _EstadoArea())
                if agora_dentro == st.dentro:
                    st.desde = None
                    continue
                if st.desde is None:
                    st.desde = t
                    continue
                espera = ENTRAR_S if agora_dentro else SAIR_S
                if t - st.desde >= espera:
                    if agora_dentro:
                        st.dentro, st.entrou_em = True, st.desde
                        out.append(Ocorrencia("chegou", z, st.desde))
                    else:
                        dur = st.desde - (st.entrou_em or st.desde)
                        out.append(Ocorrencia("saiu", z, st.desde, max(0.0, dur)))
                        st.dentro, st.entrou_em = False, None
                    st.desde = None
        return out

    def areas_atuais(self, pessoa: int) -> list[str]:
        return [zid for (p, zid), st in self._areas.items() if p == pessoa and st.dentro]
