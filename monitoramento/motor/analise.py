"""
Visitas, atendentes e indicadores — em cima do rastreamento e das zonas.

Regras (sem chute):
  - VISITA começa quando um cliente atravessa a porta para dentro e termina quando atravessa pra fora.
  - Sumiu da imagem NÃO é saída. Se o rastreamento acaba sem passar pela porta: visita INCONCLUSIVA.
  - Saída pela porta de alguém sem entrada registrada (ex.: ganhou número novo lá dentro): conta a
    saída, mas a visita fica INCONCLUSIVA ("saída sem entrada identificada").
  - ATENDENTE: usa a cor do uniforme (na maior parte do tempo) OU ficou tempo suficiente na área do
    balcão. Atendente não abre visita e, se já tinha uma aberta, ela sai da conta dos clientes.
    Dá para corrigir na mão no painel (Marcar como atendente / cliente).
  - Os tempos (caixa, atendimento, fila) somam todas as passagens daquela visita.
"""
from __future__ import annotations

import statistics
import time
from collections import Counter, deque
from dataclasses import dataclass, field

from .zonas import MotorZonas, Ocorrencia

NOMES_ZONA = {"caixa": "caixa", "atendimento": "atendimento", "fila": "fila", "balcao": "balcão"}


@dataclass
class Visita:
    numero: int
    cliente: int
    entrada: float | None
    saida: float | None = None
    status: str = "em_andamento"        # em_andamento | concluida | inconclusiva
    motivo: str = ""
    tipo: str = "cliente"               # cliente | atendente
    tempos: dict = field(default_factory=lambda: {"caixa": 0.0, "atendimento": 0.0, "fila": 0.0})
    passou: set = field(default_factory=set)
    linha_do_tempo: list = field(default_factory=list)
    id_banco: int | None = None

    def permanencia(self, agora: float) -> float | None:
        if self.entrada is None:
            return None
        return (self.saida or agora) - self.entrada

    def resumo(self, agora: float) -> dict:
        return {
            "numero": self.numero, "cliente": self.cliente, "entrada": self.entrada, "saida": self.saida,
            "status": self.status, "motivo": self.motivo, "tipo": self.tipo,
            "permanencia_s": round(self.permanencia(agora), 1) if self.entrada else None,
            "passou_caixa": "caixa" in self.passou, "passou_atendimento": "atendimento" in self.passou,
            "passou_fila": "fila" in self.passou,
            "tempo_caixa_s": round(self.tempos["caixa"], 1), "tempo_atendimento_s": round(self.tempos["atendimento"], 1),
            "tempo_fila_s": round(self.tempos["fila"], 1),
            "linha_do_tempo": self.linha_do_tempo,
        }


@dataclass
class Pessoa:
    cliente: int
    cores: Counter = field(default_factory=Counter)
    tempo_balcao: float = 0.0
    no_balcao_desde: float | None = None
    atendente: bool = False
    motivo_atendente: str = ""
    manual: str | None = None            # "atendente" | "cliente" (correção na mão)
    visita: Visita | None = None
    zonas_agora: set = field(default_factory=set)
    entrou_zona: dict = field(default_factory=dict)


class Analise:
    def __init__(self, cfg_atendentes: dict, registrar=None, relogio=time.time):
        self.zonas = MotorZonas()
        self.cfg = cfg_atendentes
        self.registrar = registrar or (lambda *a, **k: None)   # callback pro banco
        self.relogio = relogio
        self.pessoas: dict[int, Pessoa] = {}
        self.visitas: list[Visita] = []
        self.eventos: deque = deque(maxlen=200)
        self.cont = {"entradas": 0, "saidas": 0, "entradas_atendentes": 0, "saidas_atendentes": 0}
        self._num = 0
        self.manuais: dict[int, str] = {}

    # ---- atendentes ---------------------------------------------------------------
    def _avaliar_atendente(self, p: Pessoa, agora: float) -> None:
        if p.manual:
            novo, motivo = p.manual == "atendente", "marcado no painel"
        else:
            cores_unif = set(self.cfg.get("uniforme_cores") or [])
            total = sum(p.cores.values())
            uniforme = bool(cores_unif) and total >= 8 and sum(p.cores[c] for c in cores_unif) / total >= 0.6
            balcao = p.tempo_balcao + ((agora - p.no_balcao_desde) if p.no_balcao_desde else 0) >= float(self.cfg.get("balcao_min_s", 20))
            novo = uniforme or balcao
            motivo = "uniforme" if uniforme else ("ficou na área do balcão" if balcao else "")
        if novo != p.atendente:
            p.atendente, p.motivo_atendente = novo, motivo
            if novo:
                self._evento(agora, p.cliente, "atendente", f"reconhecido como atendente ({motivo})")
                if p.visita and p.visita.status == "em_andamento":
                    p.visita.tipo = "atendente"
                    self._linha(p.visita, agora, "Reconhecido como atendente — fora da conta de clientes")
                    self.registrar("visita", p.visita)
            elif p.visita:
                p.visita.tipo = "cliente"
                self.registrar("visita", p.visita)

    def marcar(self, cliente: int, como: str | None) -> bool:
        p = self.pessoas.get(cliente)
        if not p:
            return False
        p.manual = como
        self._avaliar_atendente(p, self.relogio())
        return True

    # ---- eventos -------------------------------------------------------------------
    def _evento(self, t, cliente, tipo, detalhe):
        self.eventos.append({"t": t, "cliente": cliente, "tipo": tipo, "detalhe": detalhe})

    def _linha(self, v: Visita, t: float, texto: str):
        v.linha_do_tempo.append({"t": t, "texto": texto})

    def _nova_visita(self, cliente: int, entrada: float | None, status="em_andamento", motivo="") -> Visita:
        self._num += 1
        v = Visita(self._num, cliente, entrada, status=status, motivo=motivo)
        self.visitas.append(v)
        return v

    # ---- laço ----------------------------------------------------------------------
    def atualizar(self, ativos: list[dict], w: int, h: int, agora: float | None = None) -> None:
        """ativos: [{cliente, pe:(x,y) normalizado, camisa}] das pessoas vistas neste quadro."""
        agora = agora or self.relogio()
        for a in ativos:
            p = self.pessoas.get(a["cliente"])
            if p is None:
                p = self.pessoas[a["cliente"]] = Pessoa(a["cliente"], manual=self.manuais.get(a["cliente"]))
            if a.get("camisa"):
                p.cores[a["camisa"]] += 1
            for oc in self.zonas.atualizar(a["cliente"], a["pe"], agora, w, h):
                self._ocorrencia(p, oc, agora)
            self._avaliar_atendente(p, agora)

    def _ocorrencia(self, p: Pessoa, oc: Ocorrencia, agora: float) -> None:
        z = oc.zona
        if oc.tipo == "entrada":
            if p.atendente:
                self.cont["entradas_atendentes"] += 1
                return
            self.cont["entradas"] += 1
            if p.visita and p.visita.status == "em_andamento":
                return  # já estava dentro (ex.: voltou pra trás na porta); não abre outra
            p.visita = self._nova_visita(p.cliente, oc.t)
            self._linha(p.visita, oc.t, f"Entrada identificada ({z.nome})")
            self._evento(oc.t, p.cliente, "entrada", f"entrou pela {z.nome}")
            self.registrar("visita", p.visita)
        elif oc.tipo == "saida":
            if p.atendente:
                self.cont["saidas_atendentes"] += 1
                return
            self.cont["saidas"] += 1
            v = p.visita
            if v and v.status == "em_andamento":
                v.saida, v.status = oc.t, "concluida"
                self._linha(v, oc.t, f"Saiu da loja ({z.nome})")
            else:
                v = p.visita = self._nova_visita(p.cliente, None, status="inconclusiva", motivo="saída sem entrada identificada")
                v.saida = oc.t
                self._linha(v, oc.t, f"Saída pela {z.nome} sem entrada registrada")
            self._evento(oc.t, p.cliente, "saida", f"saiu pela {z.nome}")
            self.registrar("visita", v)
        elif oc.tipo in ("chegou", "saiu"):
            nome = NOMES_ZONA.get(z.tipo, z.tipo)
            if z.tipo == "balcao":
                if oc.tipo == "chegou":
                    p.no_balcao_desde = oc.t
                else:
                    p.tempo_balcao += oc.duracao or 0
                    p.no_balcao_desde = None
                return
            v = p.visita if (p.visita and p.visita.status == "em_andamento") else None
            if oc.tipo == "chegou":
                p.zonas_agora.add(z.tipo)
                if v:
                    v.passou.add(z.tipo)
                    self._linha(v, oc.t, f"Chegou ao {nome}" if z.tipo != "fila" else "Entrou na fila")
                if not p.atendente:
                    self._evento(oc.t, p.cliente, f"chegou_{z.tipo}", f"chegou ao {nome}")
            else:
                p.zonas_agora.discard(z.tipo)
                if v:
                    v.tempos[z.tipo] = v.tempos.get(z.tipo, 0) + (oc.duracao or 0)
                    self._linha(v, oc.t, f"Saiu do {nome} ({int(oc.duracao or 0)} s)" if z.tipo != "fila" else f"Saiu da fila ({int(oc.duracao or 0)} s)")
            if v:
                self.registrar("visita", v)

    def encerrar_pessoa(self, cliente: int, visto_por_ultimo: float) -> None:
        """Rastreamento acabou (sumiu e não voltou). Não é saída da loja."""
        p = self.pessoas.pop(cliente, None)
        if not p:
            return
        for oc in self.zonas.esquecer(cliente, visto_por_ultimo):
            self._ocorrencia(p, oc, visto_por_ultimo)
        v = p.visita
        if v and v.status == "em_andamento":
            v.status, v.motivo = "inconclusiva", "rastreamento perdido antes da saída"
            self._linha(v, visto_por_ultimo, "Rastreamento perdido antes de passar pela porta")
            self.registrar("visita", v)

    # ---- painel ---------------------------------------------------------------------
    def estado_pessoa(self, cliente: int) -> dict:
        p = self.pessoas.get(cliente)
        if not p:
            return {}
        return {
            "atendente": p.atendente, "motivo_atendente": p.motivo_atendente, "manual": p.manual,
            "zonas": sorted(p.zonas_agora),
            "na_loja": bool(p.visita and p.visita.status == "em_andamento"),
            "visita": p.visita.numero if p.visita else None,
        }

    def contadores(self, agora: float | None = None) -> dict:
        agora = agora or self.relogio()
        clientes = [v for v in self.visitas if v.tipo == "cliente"]
        concl = [v for v in clientes if v.status == "concluida"]
        andam = [v for v in clientes if v.status == "em_andamento"]
        perm = [v.permanencia(agora) for v in concl]

        def media(xs):
            return round(sum(xs) / len(xs), 1) if xs else None

        def tempos(chave):
            return [v.tempos[chave] for v in concl if chave in v.passou and v.tempos[chave] > 0]

        no_caixa = sum(1 for p in self.pessoas.values() if not p.atendente and "caixa" in p.zonas_agora)
        return {
            "entradas": self.cont["entradas"],
            "saidas": self.cont["saidas"],
            "clientes_na_loja": len(andam),
            "no_caixa_agora": no_caixa,
            "atendentes_na_imagem": sum(1 for p in self.pessoas.values() if p.atendente),
            "passaram_caixa": sum(1 for v in clientes if "caixa" in v.passou),
            "visitas_concluidas": len(concl),
            "visitas_em_andamento": len(andam),
            "visitas_inconclusivas": sum(1 for v in clientes if v.status == "inconclusiva"),
            "permanencia_media_s": media(perm),
            "permanencia_mediana_s": round(statistics.median(perm), 1) if perm else None,
            "permanencia_maior_s": round(max(perm), 1) if perm else None,
            "caixa_medio_s": media(tempos("caixa")),
            "atendimento_medio_s": media(tempos("atendimento")),
            "fila_medio_s": media(tempos("fila")),
            "em_andamento_tempos_s": [round(v.permanencia(agora), 1) for v in andam],
        }
