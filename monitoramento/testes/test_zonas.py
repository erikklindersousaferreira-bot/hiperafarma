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
    t = parado(a, 2, (0.15, 0.15), t, 20)
    assert a.estado_pessoa(2)["atendente"]
    t = andar(a, 2, (0.15, 0.15), (0.5, 0.95), t, 3)   # sai
    c = a.contadores(t)
    assert c["entradas"] == 1        # a entrada já tinha sido contada antes de saber
    assert c["visitas_concluidas"] == 0 and c["saidas"] == 0
    assert a.cont["saidas_atendentes"] == 1


def test_atendente_por_uniforme_nao_abre_visita():
    a = nova(cores=["branco"])
    t = parado(a, 3, (0.5, 0.5), 0, 2, camisa="branco")
    assert a.estado_pessoa(3)["atendente"]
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
