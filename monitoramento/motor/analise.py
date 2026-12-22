"""
Visitas, atendentes, compra provável e indicadores — em cima do rastreamento e das zonas.

Regras (sem chute):
  ENTRADA / SAÍDA
  - Linha da PORTA: atravessou pra dentro = entrada; pra fora = saída.
  - ÁREA DA PORTA (porta na beirada da imagem, onde a pessoa já "nasce" lá dentro):
      apareceu na área da porta e depois ficou >= 1 s fora dela (lá dentro da loja) = entrada;
      esteve lá dentro e sumiu estando na área da porta = saída.
  - Sumiu em qualquer outro lugar NÃO é saída: a visita fica INCONCLUSIVA.
  - Saída sem entrada registrada: conta a saída, visita INCONCLUSIVA.
  ATENDENTE
  - Cor do uniforme (na maior parte do tempo) OU tempo na área do balcão; ou marcado no painel.
    Atendente não abre visita nem entra nos números.
  COMPRA PROVÁVEL (sempre estimativa, nunca "venda confirmada")
  - Sinais da visita: passou no caixa (tempo mínimo), foi atendido (ficou perto de um atendente),
    saiu com bolsa/sacola que não tinha ao entrar.
  - Concluída + (caixa ou atendimento)                       -> "provavel"
  - Concluída + saiu com objeto novo, sem caixa/atendimento  -> "verificar"
  - Concluída sem nenhum sinal                               -> "sem_sinal"
  - Inconclusiva                                             -> sem avaliação
"""
from __future__ import annotations

import math
import statistics
import time
from collections import Counter, deque
from dataclasses import dataclass, field

from .zonas import MotorZonas, Ocorrencia, dentro_poligono

NOMES_ZONA = {"caixa": "caixa", "atendimento": "atendimento", "fila": "fila", "balcao": "balcão"}
FORA_DA_PORTA_S = 1.0       # tempo fora da área da porta pra contar entrada
JANELA_OBJ_ENTRADA_S = 3.0  # olha se já tinha bolsa/sacola nos primeiros segundos
JANELA_OBJ_SAIDA_S = 4.0    # e nos últimos segundos antes de sair
# A sacola "pisca" (aparece num quadro, some no outro). Ela só vale depois de vista em vários quadros
# de uma janela curta, e depois de confirmada fica "na mão" por um tempo mesmo sem ser vista.
SACOLA_JANELA_S = 2.5
SACOLA_MIN_QUADROS = 3
SACOLA_MIN_FRACAO = 0.2
SACOLA_MEMORIA_S = 6.0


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
    interacao_s: float = 0.0
    atendido_avisado: bool = False
    obj_entrada: str | None = None
    obj_saida: str | None = None
    venda: str | None = None            # provavel | verificar | sem_sinal | None
    venda_motivo: str = ""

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
            "interacao_s": round(self.interacao_s, 1), "obj_entrada": self.obj_entrada, "obj_saida": self.obj_saida,
            "venda": self.venda, "venda_motivo": self.venda_motivo,
            "linha_do_tempo": self.linha_do_tempo,
        }


@dataclass
class Pessoa:
    cliente: int
    cores: Counter = field(default_factory=Counter)
    tempo_balcao: float = 0.0
    no_balcao_desde: float | None = None
    em_balcao: bool = False
    atendente: bool = False
    motivo_atendente: str = ""
    manual: str | None = None            # "atendente" | "cliente" (correção na mão)
    visita: Visita | None = None
    zonas_agora: set = field(default_factory=set)
    caixa: tuple | None = None           # caixa normalizada (x1, y1, x2, y2)
    ult_t: float | None = None
    # área da porta
    nasceu_na_porta: bool | None = None
    fora_porta_desde: float | None = None
    esteve_dentro: bool = False
    na_porta: bool = False
    zona_porta: object = None
    posicoes: deque = field(default_factory=lambda: deque(maxlen=40))   # (t, pé) recentes
    # objetos (bolsa/sacola) vistos com a pessoa: (t, nome)
    objetos: deque = field(default_factory=lambda: deque(maxlen=120))
    objeto_agora: str | None = None      # o que foi visto NESTE quadro (pisca)
    com_sacola: str | None = None        # estado estável (confirmado, com memória)
    sacola_ate: float = 0.0


class Analise:
    def __init__(self, cfg: dict, registrar=None, relogio=time.time):
        self.zonas = MotorZonas()
        self.cfg = cfg
        self.registrar = registrar or (lambda *a, **k: None)   # callback pro banco
        self.relogio = relogio
        self.pessoas: dict[int, Pessoa] = {}
        self.visitas: list[Visita] = []
        self.eventos: deque = deque(maxlen=200)
        self.cont = {"entradas": 0, "saidas": 0, "entradas_atendentes": 0, "saidas_atendentes": 0}
        self._num = 0
        self.manuais: dict[int, str] = {}

    def _c(self, chave: str, padrao: float) -> float:
        try:
            return float(self.cfg.get(chave, padrao))
        except (TypeError, ValueError):
            return padrao

    # ---- atendentes ---------------------------------------------------------------
    def _avaliar_atendente(self, p: Pessoa, agora: float) -> None:
        if p.manual:
            novo, motivo = p.manual == "atendente", "marcado no painel"
        else:
            cores_unif = set(self.cfg.get("uniforme_cores") or [])
            total = sum(p.cores.values())
            t_balcao = p.tempo_balcao + ((agora - p.no_balcao_desde) if p.no_balcao_desde is not None else 0)
            tem_balcao = any(z.ativa and z.tipo == "balcao" for z in self.zonas.zonas)
            entrou_pela_porta = p.visita is not None and p.visita.entrada is not None
            # Cor da roupa sozinha engana (cliente de camisa preta, por ex.): só vale pra quem
            # também já esteve atrás do balcão, e nunca pra quem entrou pela porta como cliente.
            uniforme = (bool(cores_unif) and total >= 8 and sum(p.cores[c] for c in cores_unif) / total >= 0.6
                        and (t_balcao > 0 or not tem_balcao) and not entrou_pela_porta)
            # quem entrou pela porta precisa ficar bem mais tempo atrás do balcão pra virar atendente
            limite = self._c("balcao_min_s", 20) * (3 if entrou_pela_porta else 1)
            balcao = t_balcao >= limite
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
    def atualizar(self, ativos: list[dict], w: int, h: int, agora: float | None = None, objetos: list[dict] | None = None) -> None:
        """ativos: [{cliente, pe:(x,y), caixa:(x1,y1,x2,y2), camisa}] normalizados; objetos: [{nome, caixa}]."""
        agora = agora or self.relogio()
        areas_porta = [z for z in self.zonas.zonas if z.ativa and z.tipo == "porta_area" and len(z.pontos) >= 3]
        vistos = []
        for a in ativos:
            p = self.pessoas.get(a["cliente"])
            if p is None:
                p = self.pessoas[a["cliente"]] = Pessoa(a["cliente"], manual=self.manuais.get(a["cliente"]))
            if a.get("camisa"):
                p.cores[a["camisa"]] += 1
            if a.get("caixa") is not None:
                p.caixa = tuple(a["caixa"])
            for oc in self.zonas.atualizar(a["cliente"], a["pe"], agora, w, h):
                self._ocorrencia(p, oc, agora)
            p.posicoes.append((agora, tuple(a["pe"])))
            if areas_porta:
                if p.nasceu_na_porta is None:
                    # a pessoa só ganha número depois de alguns quadros: olha de onde a trilha começou
                    for pt in a.get("origem") or []:
                        z = next((z for z in areas_porta if dentro_poligono(pt, z.pontos)), None)
                        if z is not None:
                            p.nasceu_na_porta, p.zona_porta = True, z
                            break
                self._area_porta(p, a["pe"], areas_porta, agora)
            self._avaliar_atendente(p, agora)
            vistos.append(p)

        self._associar_objetos(vistos, objetos or [], agora)
        self._interacoes(vistos, agora)
        for p in vistos:
            p.ult_t = agora

    # ---- área da porta -----------------------------------------------------------------
    def _area_porta(self, p: Pessoa, pe, areas, agora: float) -> None:
        dentro_area = next((z for z in areas if dentro_poligono(pe, z.pontos)), None)
        if p.nasceu_na_porta is None:
            p.nasceu_na_porta = dentro_area is not None
        p.na_porta = dentro_area is not None
        if dentro_area is not None:
            p.fora_porta_desde = None
            p.zona_porta = dentro_area
            return
        if p.fora_porta_desde is None:
            p.fora_porta_desde = agora
        if agora - p.fora_porta_desde >= FORA_DA_PORTA_S and not p.esteve_dentro:
            p.esteve_dentro = True
            aberta = p.visita and p.visita.status == "em_andamento"
            if p.nasceu_na_porta and not aberta:
                self._ocorrencia(p, Ocorrencia("entrada", p.zona_porta or areas[0], p.fora_porta_desde), agora)

    def _sumiu_indo_pra_porta(self, p: Pessoa) -> bool:
        """Com a IA a poucos quadros por segundo, quem sai rápido some ANTES de ser visto na área da
        porta. Vale como saída se: esteve na área nos últimos 2 s, ou se, seguindo a direção em que
        andava, chegaria na área em até 1 s."""
        areas = [z for z in self.zonas.zonas if z.ativa and z.tipo == "porta_area" and len(z.pontos) >= 3]
        if not areas or not p.posicoes:
            return False
        t_fim = p.posicoes[-1][0]
        for t, pe in reversed(p.posicoes):
            if t_fim - t > 2.0:
                break
            z = next((z for z in areas if dentro_poligono(pe, z.pontos)), None)
            if z is not None:
                p.zona_porta = z
                return True
        antigos = [(t, pe) for t, pe in p.posicoes if t_fim - t >= 0.3]
        if antigos:
            t0, (x0, y0) = antigos[-1]
            x1, y1 = p.posicoes[-1][1]
            dt = max(t_fim - t0, 1e-3)
            for passo in (0.25, 0.5, 0.75, 1.0):
                pt = (x1 + (x1 - x0) / dt * passo, y1 + (y1 - y0) / dt * passo)
                z = next((z for z in areas if dentro_poligono(pt, z.pontos)), None)
                if z is not None:
                    p.zona_porta = z
                    return True
        return False

    # ---- objetos (bolsa/sacola) ----------------------------------------------------------
    def _associar_objetos(self, pessoas: list[Pessoa], objetos: list[dict], agora: float) -> None:
        for p in pessoas:
            p.objeto_agora = None
        for o in objetos:
            ox1, oy1, ox2, oy2 = o["caixa"]
            cx, cy = (ox1 + ox2) / 2, (oy1 + oy2) / 2
            melhor, dist = None, 1e9
            for p in pessoas:
                if not p.caixa:
                    continue
                x1, y1, x2, y2 = p.caixa
                bw, bh = x2 - x1, y2 - y1
                # bolsa/sacola fica do lado ou na frente do corpo (inclusive com a mão levantada)
                if x1 - 0.4 * bw <= cx <= x2 + 0.4 * bw and y1 - 0.1 * bh <= cy <= y2 + 0.05 * bh:
                    d = abs(cx - (x1 + x2) / 2) / max(bw, 1e-6)
                    if d < dist:
                        melhor, dist = p, d
            if melhor is not None:
                melhor.objeto_agora = o["nome"]
        for p in pessoas:
            p.objetos.append((agora, p.objeto_agora))
            self._estado_sacola(p, agora)

    def _estado_sacola(self, p: Pessoa, agora: float) -> None:
        janela = [n for (t, n) in p.objetos if agora - t <= SACOLA_JANELA_S]
        vistos = [n for n in janela if n]
        if len(vistos) >= SACOLA_MIN_QUADROS and len(vistos) / max(1, len(janela)) >= SACOLA_MIN_FRACAO:
            nome = Counter(vistos).most_common(1)[0][0]
            novo = p.com_sacola is None
            p.com_sacola, p.sacola_ate = nome, agora + SACOLA_MEMORIA_S
            v = p.visita
            if novo and v and v.status == "em_andamento" and not p.atendente:
                if v.entrada is not None and agora <= v.entrada + JANELA_OBJ_ENTRADA_S:
                    v.obj_entrada = v.obj_entrada or nome
                elif not v.obj_entrada and not v.obj_saida:
                    v.obj_saida = nome   # pegou a sacola lá dentro (fica marcado até sair)
                    self._linha(v, agora, f"Pegou {nome}")
                    self._evento(agora, p.cliente, "pegou_sacola", f"pegou {nome}")
                    self.registrar("visita", v)
        elif p.com_sacola and agora > p.sacola_ate:
            p.com_sacola = None

    def _objeto_na_saida(self, p: Pessoa, t_saida: float) -> str | None:
        if p.com_sacola:
            return p.com_sacola
        nomes = [n for (t, n) in p.objetos if n and t_saida - JANELA_OBJ_SAIDA_S <= t <= t_saida + 0.5]
        return Counter(nomes).most_common(1)[0][0] if len(nomes) >= SACOLA_MIN_QUADROS else None

    # ---- atendimento (cliente perto de um atendente) ---------------------------------------
    def _interacoes(self, pessoas: list[Pessoa], agora: float) -> None:
        atendentes = [p for p in pessoas if p.atendente and p.caixa]
        if not atendentes:
            return
        for p in pessoas:
            v = p.visita
            if p.atendente or not p.caixa or not v or v.status != "em_andamento" or p.ult_t is None:
                continue
            dt = min(0.5, max(0.0, agora - p.ult_t))
            x1, y1, x2, y2 = p.caixa
            for a in atendentes:
                ax1, ay1, ax2, ay2 = a.caixa
                largura = ((x2 - x1) + (ax2 - ax1)) / 2
                d = math.hypot((x1 + x2) / 2 - (ax1 + ax2) / 2, (y1 + y2) / 2 - (ay1 + ay2) / 2)
                if d <= 1.4 * largura:
                    v.interacao_s += dt
                    if not v.atendido_avisado and v.interacao_s >= self._c("interacao_min_s", 2):
                        v.atendido_avisado = True
                        self._linha(v, agora, f"Atendido por Atendente #{a.cliente:03d}")
                        self._evento(agora, p.cliente, "atendido", f"atendido pelo #{a.cliente:03d}")
                        self.registrar("visita", v)
                    break

    # ---- compra provável -------------------------------------------------------------------
    def _avaliar_venda(self, p: Pessoa, v: Visita) -> None:
        t = v.saida or self.relogio()
        # vale a sacola pega lá dentro (já confirmada) ou a vista na hora de sair
        v.obj_saida = v.obj_saida or self._objeto_na_saida(p, t)
        minimo = self._c("venda_caixa_min_s", 5)
        caixa = v.tempos.get("caixa", 0) >= minimo
        atend = v.interacao_s >= self._c("interacao_min_s", 2) or v.tempos.get("atendimento", 0) >= minimo
        novo_obj = v.obj_saida is not None and v.obj_entrada is None
        sinais = []
        if caixa:
            sinais.append(f"passou {int(v.tempos['caixa'])} s no caixa")
        if atend:
            sinais.append("foi atendido")
        if novo_obj:
            sinais.append(f"saiu com {v.obj_saida} que não tinha ao entrar")
        if caixa or atend:
            v.venda = "provavel"
        elif novo_obj:
            v.venda = "verificar"
        else:
            v.venda = "sem_sinal"
        v.venda_motivo = ", ".join(sinais) if sinais else "não passou no caixa nem foi atendido"
        if v.obj_saida and not novo_obj:
            v.venda_motivo += f" (já entrou com {v.obj_entrada})"
        texto = {"provavel": "Compra provável", "verificar": "Saiu com objeto sem passar no caixa — conferir",
                 "sem_sinal": "Sem sinal de compra"}[v.venda]
        self._linha(v, t, f"{texto}: {v.venda_motivo}")
        if v.venda != "sem_sinal":
            self._evento(t, p.cliente, "compra" if v.venda == "provavel" else "verificar", texto.lower())

    # ---- ocorrências de zona -----------------------------------------------------------------
    def _ocorrencia(self, p: Pessoa, oc: Ocorrencia, agora: float) -> None:
        z = oc.zona
        if oc.tipo == "entrada":
            if p.atendente:
                self.cont["entradas_atendentes"] += 1
                return
            if p.visita and p.visita.status == "em_andamento":
                return  # já estava dentro (voltou pra trás na porta / contado pela outra regra)
            self.cont["entradas"] += 1
            p.esteve_dentro = True
            p.visita = self._nova_visita(p.cliente, oc.t)
            self._linha(p.visita, oc.t, f"Entrada identificada ({z.nome})")
            self._evento(oc.t, p.cliente, "entrada", f"entrou pela {z.nome}")
            if p.com_sacola:                       # já estava com bolsa/sacola?
                p.visita.obj_entrada = p.com_sacola
            self.registrar("visita", p.visita)
        elif oc.tipo == "saida":
            if p.atendente:
                self.cont["saidas_atendentes"] += 1
                return
            v = p.visita
            if v and v.status == "concluida" and v.saida is not None and oc.t - v.saida < 5:
                return  # mesma saída contada pela outra regra (linha + área)
            self.cont["saidas"] += 1
            if v and v.status == "em_andamento":
                v.saida, v.status = oc.t, "concluida"
                self._linha(v, oc.t, f"Saiu da loja ({z.nome})")
                self._avaliar_venda(p, v)
            else:
                v = p.visita = self._nova_visita(p.cliente, None, status="inconclusiva", motivo="saída sem entrada identificada")
                v.saida = oc.t
                self._linha(v, oc.t, f"Saída pela {z.nome} sem entrada registrada")
            self._evento(oc.t, p.cliente, "saida", f"saiu pela {z.nome}")
            self.registrar("visita", v)
        elif oc.tipo in ("chegou", "saiu"):
            nome = NOMES_ZONA.get(z.tipo, z.tipo)
            # Tempo de balcão só conta quando a pessoa NÃO está numa área de cliente (caixa, atendimento,
            # fila). Assim, se as zonas se sobrepõem, o cliente esperando no caixa não vira "atendente".
            if z.tipo == "balcao":
                if oc.tipo == "chegou":
                    p.em_balcao = True
                    if not p.zonas_agora:
                        p.no_balcao_desde = oc.t
                else:
                    p.em_balcao = False
                    if p.no_balcao_desde is not None:
                        p.tempo_balcao += max(0.0, oc.t - p.no_balcao_desde)
                    p.no_balcao_desde = None
                return
            if oc.tipo == "chegou" and p.no_balcao_desde is not None:
                p.tempo_balcao += max(0.0, oc.t - p.no_balcao_desde)
                p.no_balcao_desde = None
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
                if p.em_balcao and not p.zonas_agora and p.no_balcao_desde is None:
                    p.no_balcao_desde = oc.t
                if v:
                    v.tempos[z.tipo] = v.tempos.get(z.tipo, 0) + (oc.duracao or 0)
                    self._linha(v, oc.t, f"Saiu do {nome} ({int(oc.duracao or 0)} s)" if z.tipo != "fila" else f"Saiu da fila ({int(oc.duracao or 0)} s)")
            if v:
                self.registrar("visita", v)

    def encerrar_pessoa(self, cliente: int, visto_por_ultimo: float) -> None:
        """Rastreamento acabou (sumiu e não voltou). Só é saída se sumiu NA ÁREA DA PORTA."""
        p = self.pessoas.pop(cliente, None)
        if not p:
            return
        for oc in self.zonas.esquecer(cliente, visto_por_ultimo):
            self._ocorrencia(p, oc, visto_por_ultimo)
        if p.esteve_dentro and not p.na_porta:
            p.na_porta = self._sumiu_indo_pra_porta(p)
        if p.na_porta and p.esteve_dentro and p.zona_porta is not None:
            if p.atendente:
                self.cont["saidas_atendentes"] += 1
            elif p.visita is None or p.visita.status == "em_andamento":
                self._ocorrencia(p, Ocorrencia("saida", p.zona_porta, visto_por_ultimo), visto_por_ultimo)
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
        aberta = bool(p.visita and p.visita.status == "em_andamento")
        return {
            "atendente": p.atendente, "motivo_atendente": p.motivo_atendente, "manual": p.manual,
            "zonas": sorted(p.zonas_agora),
            "na_loja": aberta,
            "visita": p.visita.numero if p.visita else None,
            "objeto": p.com_sacola,
            "atendido": aberta and p.visita.atendido_avisado,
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

        provaveis = sum(1 for v in concl if v.venda == "provavel")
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
            "compras_provaveis": provaveis,
            "verificar": sum(1 for v in concl if v.venda == "verificar"),
            "conversao_estimada_pct": round(100 * provaveis / len(concl)) if concl else None,
            "permanencia_media_s": media(perm),
            "permanencia_mediana_s": round(statistics.median(perm), 1) if perm else None,
            "permanencia_maior_s": round(max(perm), 1) if perm else None,
            "caixa_medio_s": media(tempos("caixa")),
            "atendimento_medio_s": media(tempos("atendimento")),
            "fila_medio_s": media(tempos("fila")),
            "em_andamento_tempos_s": [round(v.permanencia(agora), 1) for v in andam],
        }
