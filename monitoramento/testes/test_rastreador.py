"""
Cenários do item 17 que dá pra testar sem câmera, com detecções sintéticas.
(Os testes com a webcam de verdade estão no roteiro do README.)

Rodar:  .venv\\Scripts\\python -m pytest testes -q
"""
import numpy as np
import pytest

from motor.aparencia import Aparencia, BINS
from motor.rastreador import Entrada, Parametros, Rastreador

FPS = 15
N = BINS[0] * BINS[1] * BINS[2]


def roupa(camisa_bin: int, calca_bin: int, ruido: float = 0.0, seed: int = 0) -> Aparencia:
    """Histograma concentrado em um 'bin' de cor (com ruído opcional)."""
    rng = np.random.default_rng(seed)

    def h(b):
        v = np.full(N, 0.002, dtype=np.float32) + rng.random(N).astype(np.float32) * ruido
        v[b] += 1.0
        return v / v.sum()

    return Aparencia(h(camisa_bin), h(calca_bin), "azul", "preto", 1.0)


AZUL_PRETO = (100, 5)
VERMELHO_JEANS = (3, 120)


def pessoa(cx, pe=400, altura=240, larg=80):
    return np.array([cx - larg / 2, pe - altura, cx + larg / 2, pe], dtype=float)


def rodar(rast, quadros):
    """quadros: lista de listas de (caixa, aparencia, conf). Retorna dict quadro -> {cliente: cx}."""
    saida = []
    for k, dets in enumerate(quadros):
        t = k / FPS
        ativos = rast.atualizar([Entrada(c, conf, ap) for c, ap, conf in dets], t)
        saida.append({tr.cliente: float(tr.x[0]) for tr in ativos})
    return saida


def eventos(rast, tipo):
    return [e for e in rast.eventos if e.tipo == tipo]


def test_pessoa_andando_recebe_um_numero_so():
    r = Rastreador()
    ap = roupa(*AZUL_PRETO, ruido=0.01, seed=1)
    quadros = [[(pessoa(100 + 6 * k), ap, 0.85)] for k in range(120)]
    out = rodar(r, quadros)
    clientes = {c for q in out for c in q}
    assert clientes == {1}
    assert r.estat["confirmadas"] == 1


def test_duas_pessoas_se_cruzando_mantem_numeros():
    r = Rastreador()
    a, b = roupa(*AZUL_PRETO, 0.01, 1), roupa(*VERMELHO_JEANS, 0.01, 2)
    quadros = []
    for k in range(90):
        xa, xb = 100 + 7 * k, 730 - 7 * k
        quadros.append([(pessoa(xa), a, 0.85), (pessoa(xb, pe=405), b, 0.85)])
    out = rodar(r, quadros)
    # no começo #1 está à esquerda; no fim, #1 tem que estar à direita (seguiu a pessoa A)
    assert out[5][1] < out[5][2]
    assert out[-1][1] > out[-1][2]
    assert r.estat["confirmadas"] == 2


def test_pessoa_escondida_um_pouco_recupera_o_mesmo_numero():
    r = Rastreador()
    ap = roupa(*AZUL_PRETO, 0.01, 3)
    quadros = []
    for k in range(150):
        cx = 100 + 4 * k
        escondida = 60 <= k < 90  # 2 segundos atrás de uma prateleira
        quadros.append([] if escondida else [(pessoa(cx), roupa(*AZUL_PRETO, 0.01, 100 + k), 0.85)])
    out = rodar(r, quadros)
    assert {c for q in out for c in q} == {1}
    assert r.estat["recuperadas"] == 1


def test_pessoa_virando_de_costas_continua_com_o_numero():
    r = Rastreador()
    frente = roupa(*AZUL_PRETO, 0.01, 4)
    costas = roupa(102, 5, 0.03, 5)  # tom um pouco diferente de costas, mesma posição contínua
    quadros = [[(pessoa(300 + k), frente if k < 40 else costas, 0.85)] for k in range(80)]
    out = rodar(r, quadros)
    assert {c for q in out for c in q} == {1}


def test_duas_roupas_iguais_escondidas_juntas_nao_chuta():
    """Duas pessoas iguais somem juntas e uma reaparece entre elas: deve ser inconclusivo, não troca."""
    r = Rastreador()
    igual = roupa(*AZUL_PRETO, 0.0, 6)
    quadros = []
    for k in range(40):
        quadros.append([(pessoa(300), igual, 0.85), (pessoa(420), igual, 0.85)])
    quadros += [[] for _ in range(15)]          # 1 s escondidas
    quadros += [[(pessoa(360), igual, 0.85)] for _ in range(20)]
    rodar(r, quadros)
    assert r.estat["recuperadas"] == 0
    assert len(eventos(r, "inconclusivo")) >= 1


def test_ruido_de_um_quadro_nao_vira_cliente():
    r = Rastreador()
    ap = roupa(*AZUL_PRETO, 0.01, 7)
    quadros = [[] for _ in range(10)]
    quadros[3] = [(pessoa(200), ap, 0.9)]
    rodar(r, quadros)
    assert r.estat["confirmadas"] == 0


def test_pessoa_que_sai_e_nao_volta_e_encerrada():
    r = Rastreador(Parametros(tempo_perda_max_s=3))
    ap = roupa(*AZUL_PRETO, 0.01, 8)
    quadros = [[(pessoa(100 + 5 * k), ap, 0.85)] for k in range(30)] + [[] for _ in range(60)]
    rodar(r, quadros)
    assert len(eventos(r, "perdido")) == 1
    assert len(eventos(r, "encerrado")) == 1
    assert r.trilhas == []
