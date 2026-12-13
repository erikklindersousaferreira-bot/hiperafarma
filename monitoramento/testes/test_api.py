"""
API do motor: acesso negado sem senha, origem estranha bloqueada, desbloqueio, bloqueio.
Usa uma pasta de dados temporária (não mexe na sua senha nem no seu banco).
"""
import importlib

import pytest
from fastapi.testclient import TestClient

ORIGEM_OK = "http://localhost:5173"


@pytest.fixture()
def cliente(tmp_path, monkeypatch):
    import motor.config as config
    monkeypatch.setattr(config, "DADOS", tmp_path)
    monkeypatch.setattr(config, "ARQ_CONFIG", tmp_path / "config.json")
    import motor.app as app_mod
    app_mod = importlib.reload(app_mod)

    class DetectorFalso:  # a API não precisa do modelo de verdade para estes testes
        nome_modelo, provedor, tamanho = "falso", "CPUExecutionProvider", (416, 416)

        def __init__(self, *_a, **_k):
            pass

        def detectar(self, *_a, **_k):
            return []

    monkeypatch.setattr(app_mod, "Detector", DetectorFalso)
    monkeypatch.setattr(app_mod, "escolher_modelo", lambda: "falso")
    app_mod.COFRE.definir_senha("Senha#DeTeste2026")
    with TestClient(app_mod.app) as c:
        yield c, app_mod


def test_saude_e_publica(cliente):
    c, _ = cliente
    r = c.get("/api/saude")
    assert r.status_code == 200 and r.json()["senha_configurada"] is True


def test_sem_token_nao_entra(cliente):
    c, _ = cliente
    for rota in ("/api/status", "/api/cameras", "/api/diagnostico", "/api/eventos"):
        assert c.get(rota, headers={"Origin": ORIGEM_OK}).status_code == 401
    assert c.post("/api/monitoramento/iniciar", json={"camera": 0}, headers={"Origin": ORIGEM_OK}).status_code == 401


def test_origem_estranha_bloqueada(cliente):
    c, _ = cliente
    r = c.post("/api/auth/desbloquear", json={"senha": "Senha#DeTeste2026"}, headers={"Origin": "https://site-qualquer.com"})
    assert r.status_code == 403


def test_desbloqueio_e_bloqueio(cliente):
    c, _ = cliente
    assert c.post("/api/auth/desbloquear", json={"senha": "errada-errada"}, headers={"Origin": ORIGEM_OK}).status_code == 401
    r = c.post("/api/auth/desbloquear", json={"senha": "Senha#DeTeste2026"}, headers={"Origin": ORIGEM_OK})
    assert r.status_code == 200
    h = {"Origin": ORIGEM_OK, "Authorization": f"Bearer {r.json()['token']}"}
    assert c.get("/api/status", headers=h).status_code == 200
    assert c.post("/api/auth/bloquear", headers=h).status_code == 200
    assert c.get("/api/status", headers=h).status_code == 401


def test_websocket_exige_token(cliente):
    c, _ = cliente
    with c.websocket_connect("/ws/ao-vivo", headers={"Origin": ORIGEM_OK}) as ws:
        ws.send_text('{"token": "invalido"}')
        with pytest.raises(Exception):
            ws.receive_text()


def test_modulo_desativado(cliente):
    c, app_mod = cliente
    app_mod.CFG["modulo_ativo"] = False
    try:
        r = c.post("/api/auth/desbloquear", json={"senha": "Senha#DeTeste2026"}, headers={"Origin": ORIGEM_OK})
        assert r.status_code == 503
        assert c.get("/api/saude").json()["modulo_ativo"] is False
    finally:
        app_mod.CFG["modulo_ativo"] = True


def _entrar(c):
    r = c.post("/api/auth/desbloquear", json={"senha": "Senha#DeTeste2026"}, headers={"Origin": ORIGEM_OK})
    return {"Origin": ORIGEM_OK, "Authorization": f"Bearer {r.json()['token']}"}


def test_zonas_salvar_ler_e_validar(cliente):
    c, _ = cliente
    assert c.get("/api/zonas?camera=0", headers={"Origin": ORIGEM_OK}).status_code == 401
    h = _entrar(c)
    zonas = [
        {"id": "porta1", "tipo": "porta", "nome": "Porta", "cor": "#F5A800", "pontos": [[0.2, 0.8], [0.8, 0.8]], "lado_dentro": -1},
        {"id": "caixa1", "tipo": "caixa", "nome": "Caixa", "pontos": [[0.6, 0.1], [0.9, 0.1], [0.9, 0.4]]},
    ]
    r = c.put("/api/zonas?camera=0", json={"zonas": zonas}, headers=h)
    assert r.status_code == 200, r.text
    lidas = c.get("/api/zonas?camera=0", headers=h).json()["zonas"]
    assert [z["tipo"] for z in lidas] == ["porta", "caixa"] and lidas[0]["lado_dentro"] == -1
    ruim = [{"id": "x", "tipo": "caixa", "nome": "X", "pontos": [[0.1, 0.1], [2, 0.1], [0.5, 0.5]]}]
    assert c.put("/api/zonas?camera=0", json={"zonas": ruim}, headers=h).status_code == 400
    ruim = [{"id": "x", "tipo": "porta", "nome": "X", "pontos": [[0.1, 0.1]]}]
    assert c.put("/api/zonas?camera=0", json={"zonas": ruim}, headers=h).status_code == 400
    ruim = [{"id": "x", "tipo": "piscina", "nome": "X", "pontos": [[0.1, 0.1], [0.2, 0.2], [0.3, 0.1]]}]
    assert c.put("/api/zonas?camera=0", json={"zonas": ruim}, headers=h).status_code == 400


def test_config_atendentes_e_visao_geral(cliente):
    c, _ = cliente
    h = _entrar(c)
    r = c.put("/api/config/atendentes", json={"uniforme_cores": ["branco"], "balcao_min_s": 30}, headers=h)
    assert r.status_code == 200 and r.json()["uniforme_cores"] == ["branco"]
    assert c.put("/api/config/atendentes", json={"uniforme_cores": ["dourado"]}, headers=h).status_code == 400
    v = c.get("/api/visao-geral", headers=h).json()
    assert v["entradas"] == 0 and len(v["por_hora"]) == 24
    assert c.get("/api/visitas?dia=2026-13-40", headers=h).status_code == 400
    assert c.get("/api/visitas", headers=h).json()["visitas"] == []
