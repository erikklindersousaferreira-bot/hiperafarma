"""Cenários sintéticos de porta, áreas, visitas e atendentes (sem câmera)."""
from motor.analise import Analise
from motor.zonas import Zona, MotorZonas, dentro_poligono

W, H = 1280, 720
# porta: linha horizontal em y=0.8; loja = para cima (y menor). lado_dentro calibrado abaixo.
PORTA = Zona("p", "porta", "Porta", "#fff", [[0.2, 0.8], [0.8, 0.8]], lado_dentro=-1)
CAIXA = Zona("c", "caixa", "Caixa", "#0f0", [[0.6, 0.1], [0.9, 0.1], [0.9, 0.4], [0.6, 0.4]])
BALCAO = Zona("b", "balcao", "Balcão", "#00f", [[0.0, 0.0], [0.3, 0.0], [0.3, 0.3], [0.0, 0.3]])


def nova(cores=None, balcao_s=20):
    a = Analise({"uniforme_cores": cores or [], "balcao_min_s": balcao_s}, relogio=lambda: 0.0)
    a.zonas.definir([PORTA, CAIXA, BALCAO])
    return a


def andar(a, cliente, de, ate, t0, dur, camisa="azul", passo=0.1):
    n = int(dur / passo)
    for i in range(n + 1):
        f = i / n
        pe = (de[0] + (ate[0] - de[0]) * f, de[1] + (ate[1] - de[1]) * f)
        a.atualizar([{"cliente": cliente, "pe": pe, "camisa": camisa}], W, H, t0 + i * passo)
    return t0 + dur


def parado(a, cliente, pe, t0, dur, camisa="azul", passo=0.1):
    return andar(a, cliente, pe, pe, t0, dur, camisa, passo)


def test_lado_da_porta_e_sinal():
    # sanity: a convenção da porta de teste — pé acima da linha (y<0.8) é dentro
    m = MotorZonas()
    m.definir([PORTA])
    m.atualizar(1, (0.5, 0.95), 0, W, H)
    oc = m.atualizar(1, (0.5, 0.6), 1, W, H)
    assert [o.tipo for o in oc] == ["entrada"]


def test_visita_completa_com_caixa():
    a = nova()
    t = andar(a, 1, (0.5, 0.95), (0.5, 0.6), 0, 2)          # entra
    t = andar(a, 1, (0.5, 0.6), (0.75, 0.25), t, 2)          # vai ao caixa
    t = parado(a, 1, (0.75, 0.25), t, 30)                    # 30 s no caixa
    t = andar(a, 1, (0.75, 0.25), (0.5, 0.95), t, 3)         # sai
    c = a.contadores(t)
    assert c["entradas"] == 1 and c["saidas"] == 1
    assert c["visitas_concluidas"] == 1 and c["passaram_caixa"] == 1
    assert 28 <= c["caixa_medio_s"] <= 33
    assert 35 <= c["permanencia_media_s"] <= 38


def test_borda_da_porta_nao_conta_varias_vezes():
    a = nova()
    t = 0.0
    for i in range(40):  # balança em cima da linha (dentro da margem)
        y = 0.8 + (0.01 if i % 2 else -0.01)
        a.atualizar([{"cliente": 1, "pe": (0.5, y), "camisa": "azul"}], W, H, t)
        t += 0.1
    assert a.contadores(t)["entradas"] == 0 and a.contadores(t)["saidas"] == 0


def test_borda_da_area_nao_pisca():
    a = nova()
    t = andar(a, 1, (0.5, 0.95), (0.6, 0.25), 0, 2)
    for i in range(30):  # oscila na borda esquerda do caixa a cada 0,2 s
        x = 0.6 + (0.01 if (i // 2) % 2 else -0.01)
        a.atualizar([{"cliente": 1, "pe": (x, 0.25), "camisa": "azul"}], W, H, t)
        t += 0.1
    chegou = [e for e in a.eventos if e["tipo"] == "chegou_caixa"]
    assert len(chegou) <= 1


def test_sumiu_sem_passar_pela_porta_fica_inconclusiva():
    a = nova()
    t = andar(a, 1, (0.5, 0.95), (0.5, 0.5), 0, 2)
    a.encerrar_pessoa(1, t)
    c = a.contadores(t + 10)
    assert c["visitas_inconclusivas"] == 1 and c["visitas_concluidas"] == 0 and c["saidas"] == 0


def test_saida_sem_entrada_e_inconclusiva():
    a = nova()
    t = andar(a, 7, (0.5, 0.5), (0.5, 0.95), 0, 2)
    c = a.contadores(t)
    assert c["saidas"] == 1 and c["visitas_inconclusivas"] == 1 and c["entradas"] == 0


def test_atendente_por_balcao_fica_fora_da_conta():
    a = nova(balcao_s=15)
    t = andar(a, 2, (0.5, 0.95), (0.15, 0.15), 0, 2)   # entra e vai pro balcão
    t = parado(a, 2, (0.15, 0.15), t, 50)                # quem entrou pela porta precisa de 3x o tempo
    assert a.estado_pessoa(2)["atendente"]
    t = andar(a, 2, (0.15, 0.15), (0.5, 0.95), t, 3)   # sai
    c = a.contadores(t)
    assert c["entradas"] == 1        # a entrada já tinha sido contada antes de saber
    assert c["visitas_concluidas"] == 0 and c["saidas"] == 0
    assert a.cont["saidas_atendentes"] == 1


def test_atendente_por_uniforme_nao_abre_visita():
    a = nova(cores=["branco"])
    t = parado(a, 3, (0.15, 0.15), 0, 2, camisa="branco")   # uniforme + já passou atrás do balcão
    assert a.estado_pessoa(3)["atendente"]
    t = andar(a, 3, (0.15, 0.15), (0.5, 0.5), t, 2, camisa="branco")
    t = andar(a, 3, (0.5, 0.5), (0.5, 0.95), t, 2, camisa="branco")
    t = andar(a, 3, (0.5, 0.95), (0.5, 0.5), t + 4, 2, camisa="branco")
    c = a.contadores(t)
    assert c["entradas"] == 0 and c["saidas"] == 0


def test_marcacao_manual():
    a = nova()
    t = andar(a, 4, (0.5, 0.95), (0.5, 0.5), 0, 2)
    assert a.marcar(4, "atendente")
    assert a.contadores(t)["clientes_na_loja"] == 0
    assert a.marcar(4, None)
    assert a.contadores(t)["clientes_na_loja"] == 1


def test_poligono():
    q = [[0, 0], [1, 0], [1, 1], [0, 1]]
    assert dentro_poligono((0.5, 0.5), q) and not dentro_poligono((1.5, 0.5), q)


# ---- área da porta + compra provável ------------------------------------------------------
AREA_PORTA = Zona("ap", "porta_area", "Porta", "#fa0", [[0.0, 0.3], [0.15, 0.3], [0.15, 1.0], [0.0, 1.0]])


def nova_loja(**cfg):
    base = {"uniforme_cores": [], "balcao_min_s": 15, "venda_caixa_min_s": 5, "interacao_min_s": 2}
    base.update(cfg)
    a = Analise(base, relogio=lambda: 0.0)
    a.zonas.definir([AREA_PORTA, CAIXA, BALCAO])
    return a


def andar_com(a, cliente, de, ate, t0, dur, objeto=None, passo=0.1, outros=None):
    n = int(dur / passo)
    for i in range(n + 1):
        f = i / n
        x, y = de[0] + (ate[0] - de[0]) * f, de[1] + (ate[1] - de[1]) * f
        caixa = (x - 0.04, y - 0.3, x + 0.04, y)
        ativos = [{"cliente": cliente, "pe": (x, y), "caixa": caixa, "camisa": "azul"}] + [o(t0 + i * passo) for o in (outros or [])]
        objs = [{"nome": objeto, "caixa": (x + 0.02, y - 0.15, x + 0.06, y - 0.08)}] if objeto else []
        a.atualizar(ativos, W, H, t0 + i * passo, objs)
    return t0 + dur


def test_area_da_porta_conta_entrada_e_saida():
    a = nova_loja()
    t = andar_com(a, 1, (0.05, 0.8), (0.5, 0.7), 0, 3)        # nasce na porta e entra
    assert a.contadores(t)["entradas"] == 1
    t = andar_com(a, 1, (0.5, 0.7), (0.05, 0.8), t, 3)        # volta pra porta e some
    a.encerrar_pessoa(1, t)
    c = a.contadores(t)
    assert c["saidas"] == 1 and c["visitas_concluidas"] == 1 and c["visitas_inconclusivas"] == 0


def test_quem_so_passa_na_porta_nao_conta():
    a = nova_loja()
    t = andar_com(a, 1, (0.02, 0.9), (0.12, 0.5), 0, 3)       # fica só na área da porta (calçada/vidro)
    a.encerrar_pessoa(1, t)
    c = a.contadores(t)
    assert c["entradas"] == 0 and c["saidas"] == 0


def test_some_no_meio_da_loja_nao_e_saida():
    a = nova_loja()
    t = andar_com(a, 1, (0.05, 0.8), (0.5, 0.7), 0, 3)
    a.encerrar_pessoa(1, t)
    c = a.contadores(t)
    assert c["saidas"] == 0 and c["visitas_inconclusivas"] == 1


def test_compra_provavel_pelo_caixa():
    a = nova_loja()
    t = andar_com(a, 1, (0.05, 0.8), (0.75, 0.25), 0, 3)
    t = andar_com(a, 1, (0.75, 0.25), (0.75, 0.25), t, 10)    # 10 s no caixa
    t = andar_com(a, 1, (0.75, 0.25), (0.05, 0.8), t, 3)
    a.encerrar_pessoa(1, t)
    v = a.visitas[-1]
    assert v.venda == "provavel" and "caixa" in v.venda_motivo
    assert a.contadores(t)["compras_provaveis"] == 1 and a.contadores(t)["conversao_estimada_pct"] == 100


def test_sacola_nova_na_saida_entra_no_motivo():
    a = nova_loja()
    t = andar_com(a, 1, (0.05, 0.8), (0.75, 0.25), 0, 3)              # entra sem nada
    t = andar_com(a, 1, (0.75, 0.25), (0.75, 0.25), t, 8)
    t = andar_com(a, 1, (0.75, 0.25), (0.05, 0.8), t, 3, objeto="bolsa/sacola")   # sai com sacola
    a.encerrar_pessoa(1, t)
    v = a.visitas[-1]
    assert v.venda == "provavel" and v.obj_saida == "bolsa/sacola" and "sacola" in v.venda_motivo


def test_objeto_sem_caixa_fica_para_conferir():
    a = nova_loja()
    t = andar_com(a, 1, (0.05, 0.8), (0.5, 0.7), 0, 3)
    t = andar_com(a, 1, (0.5, 0.7), (0.5, 0.7), t, 4)
    t = andar_com(a, 1, (0.5, 0.7), (0.05, 0.8), t, 3, objeto="bolsa/sacola")
    a.encerrar_pessoa(1, t)
    assert a.visitas[-1].venda == "verificar"


def test_ja_entrou_com_bolsa_nao_conta_como_compra():
    a = nova_loja()
    t = andar_com(a, 1, (0.05, 0.8), (0.5, 0.7), 0, 3, objeto="bolsa/sacola")
    t = andar_com(a, 1, (0.5, 0.7), (0.05, 0.8), t, 3, objeto="bolsa/sacola")
    a.encerrar_pessoa(1, t)
    v = a.visitas[-1]
    assert v.obj_entrada and v.venda == "sem_sinal"


def test_atendido_pelo_atendente_vira_compra_provavel():
    a = nova_loja()
    a.pessoas[9] = __import__("motor.analise", fromlist=["Pessoa"]).Pessoa(9, atendente=True, manual="atendente")
    atendente = lambda t: {"cliente": 9, "pe": (0.55, 0.6), "caixa": (0.51, 0.3, 0.59, 0.6), "camisa": "branco"}
    t = andar_com(a, 1, (0.05, 0.8), (0.5, 0.6), 0, 3, outros=[atendente])
    t = andar_com(a, 1, (0.5, 0.6), (0.5, 0.6), t, 4, outros=[atendente])       # 4 s conversando
    t = andar_com(a, 1, (0.5, 0.6), (0.05, 0.8), t, 3, outros=[atendente])
    a.encerrar_pessoa(1, t)
    v = a.visitas[-1]
    assert v.venda == "provavel" and "atendido" in v.venda_motivo
    assert a.contadores(t)["entradas"] == 1   # o atendente não conta


def test_linha_e_area_juntas_nao_contam_dobrado():
    a = nova_loja()
    a.zonas.definir([AREA_PORTA, Zona("p", "porta", "Porta", "#fff", [[0.15, 0.3], [0.15, 1.0]], lado_dentro=-1), CAIXA])
    t = andar_com(a, 1, (0.05, 0.8), (0.5, 0.7), 0, 3)
    t = andar_com(a, 1, (0.5, 0.7), (0.05, 0.8), t, 3)
    a.encerrar_pessoa(1, t)
    c = a.contadores(t)
    assert c["entradas"] == 1 and c["saidas"] == 1 and c["visitas_concluidas"] == 1


def test_cliente_no_caixa_sobreposto_ao_balcao_nao_vira_atendente():
    a = nova_loja(balcao_min_s=10)
    caixa_sobre_balcao = Zona("c2", "caixa", "Caixa", "#0f0", [[0.0, 0.0], [0.3, 0.0], [0.3, 0.3], [0.0, 0.3]])
    a.zonas.definir([AREA_PORTA, BALCAO, caixa_sobre_balcao])          # mesma área: caixa e balcão
    t = andar_com(a, 1, (0.05, 0.8), (0.2, 0.2), 0, 3)
    t = andar_com(a, 1, (0.2, 0.2), (0.2, 0.2), t, 30)                  # 30 s parado ali
    assert not a.estado_pessoa(1)["atendente"]
    assert a.contadores(t)["entradas"] == 1


def test_atendente_so_no_balcao_continua_virando_atendente():
    a = nova_loja(balcao_min_s=10)
    t = andar_com(a, 2, (0.15, 0.15), (0.15, 0.15), 0, 15)
    assert a.estado_pessoa(2)["atendente"]


def test_cliente_de_camisa_da_cor_do_uniforme_continua_cliente():
    a = nova_loja(uniforme_cores=["azul"])          # andar_com usa camisa "azul"
    t = andar_com(a, 1, (0.05, 0.8), (0.5, 0.6), 0, 3)
    t = andar_com(a, 1, (0.5, 0.6), (0.5, 0.6), t, 10)
    assert not a.estado_pessoa(1)["atendente"]
    assert a.contadores(t)["entradas"] == 1


def test_uniforme_vale_pra_quem_ja_esteve_no_balcao():
    a = nova_loja(uniforme_cores=["azul"], balcao_min_s=60)
    t = andar_com(a, 2, (0.15, 0.15), (0.15, 0.15), 0, 3)   # 3 s no balcão (menos que o limite)
    assert a.estado_pessoa(2)["atendente"]


def test_ia_lenta_entrada_pela_origem_da_trilha():
    """Pessoa só ganha número já fora da área da porta, mas a trilha começou nela."""
    a = nova_loja()
    t = 0.0
    for i in range(12):
        x = 0.2 + i * 0.03
        a.atualizar([{"cliente": 1, "pe": (x, 0.7), "caixa": (x - 0.04, 0.4, x + 0.04, 0.7), "camisa": "azul",
                      "origem": [(0.05, 0.8), (0.1, 0.75)]}], W, H, t)
        t += 0.25
    assert a.contadores(t)["entradas"] == 1


def test_ia_lenta_saida_indo_pra_porta():
    a = nova_loja()
    t = andar_com(a, 1, (0.05, 0.8), (0.6, 0.6), 0, 3, passo=0.25)
    t = andar_com(a, 1, (0.6, 0.6), (0.3, 0.7), t, 1.5, passo=0.25)    # anda em direção à porta e some antes
    a.encerrar_pessoa(1, t)
    c = a.contadores(t)
    assert c["saidas"] == 1 and c["visitas_concluidas"] == 1


def _passos(a, cliente, de, ate, t0, dur, ver_objeto, passo=0.2):
    """Anda e só 'vê' a sacola nos quadros em que ver_objeto(i) é verdadeiro (simula o pisca-pisca)."""
    n = int(dur / passo)
    for i in range(n + 1):
        f = i / n
        x, y = de[0] + (ate[0] - de[0]) * f, de[1] + (ate[1] - de[1]) * f
        objs = [{"nome": "sacola/bolsa", "caixa": (x + 0.02, y - 0.15, x + 0.06, y - 0.08)}] if ver_objeto(i) else []
        a.atualizar([{"cliente": cliente, "pe": (x, y), "caixa": (x - 0.04, y - 0.3, x + 0.04, y), "camisa": "azul"}],
                    W, H, t0 + i * passo, objs)
    return t0 + dur


def test_sacola_piscando_vira_estado_estavel():
    a = nova_loja()
    t = _passos(a, 1, (0.05, 0.8), (0.75, 0.25), 0, 3, lambda i: False)
    t = _passos(a, 1, (0.75, 0.25), (0.75, 0.25), t, 8, lambda i: i > 20 and i % 3 == 0)   # recebe a sacola; vista 1 a cada 3
    assert a.estado_pessoa(1)["objeto"] == "sacola/bolsa"
    t = _passos(a, 1, (0.75, 0.25), (0.05, 0.8), t, 3, lambda i: False)                    # na saída nem aparece
    a.encerrar_pessoa(1, t)
    v = a.visitas[-1]
    assert v.obj_saida == "sacola/bolsa" and v.obj_entrada is None and "sacola" in v.venda_motivo
    assert any("Pegou" in x["texto"] for x in v.linha_do_tempo)


def test_um_quadro_solto_nao_vira_sacola():
    a = nova_loja()
    t = _passos(a, 1, (0.05, 0.8), (0.75, 0.25), 0, 3, lambda i: False)
    t = _passos(a, 1, (0.75, 0.25), (0.75, 0.25), t, 8, lambda i: i == 20)                 # um falso positivo
    t = _passos(a, 1, (0.75, 0.25), (0.05, 0.8), t, 3, lambda i: False)
    a.encerrar_pessoa(1, t)
    assert a.visitas[-1].obj_saida is None
