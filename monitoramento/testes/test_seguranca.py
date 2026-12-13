from motor.seguranca import Cofre, MAX_TENTATIVAS, conferir, gerar_hash, senha_valida


class Relogio:
    def __init__(self):
        self.t = 1_000_000.0

    def __call__(self):
        return self.t


def cofre(tmp_path, rel=None):
    return Cofre(tmp_path / "seguranca.json", inatividade_min=15, sessao_max_horas=12, relogio=rel or Relogio())


def test_hash_nao_guarda_a_senha(tmp_path):
    c = cofre(tmp_path)
    c.definir_senha("Farmacia#2026teste")
    texto = (tmp_path / "seguranca.json").read_text()
    assert "Farmacia#2026teste" not in texto
    assert conferir("Farmacia#2026teste", gerar_hash("Farmacia#2026teste"))


def test_senha_certa_e_errada(tmp_path):
    c = cofre(tmp_path)
    c.definir_senha("Farmacia#2026teste")
    tok, _ = c.desbloquear("errada123456")
    assert tok is None
    tok, _ = c.desbloquear("Farmacia#2026teste")
    assert tok and c.validar(tok)


def test_trava_apos_tentativas_e_sobrevive_a_reinicio(tmp_path):
    rel = Relogio()
    c = cofre(tmp_path, rel)
    c.definir_senha("Farmacia#2026teste")
    for _ in range(MAX_TENTATIVAS):
        c.desbloquear("errada123456")
    tok, msg = c.desbloquear("Farmacia#2026teste")
    assert tok is None and "tentativas" in msg
    c2 = cofre(tmp_path, rel)          # motor reiniciado
    tok, _ = c2.desbloquear("Farmacia#2026teste")
    assert tok is None
    rel.t += 61
    tok, _ = c2.desbloquear("Farmacia#2026teste")
    assert tok


def test_bloqueia_por_inatividade(tmp_path):
    rel = Relogio()
    c = cofre(tmp_path, rel)
    c.definir_senha("Farmacia#2026teste")
    tok, _ = c.desbloquear("Farmacia#2026teste")
    rel.t += 14 * 60
    assert c.validar(tok, atividade=True)
    rel.t += 14 * 60
    assert c.validar(tok)
    rel.t += 16 * 60
    assert not c.validar(tok)


def test_trocar_senha_derruba_sessoes(tmp_path):
    c = cofre(tmp_path)
    c.definir_senha("Farmacia#2026teste")
    tok, _ = c.desbloquear("Farmacia#2026teste")
    c.definir_senha("OutraSenha#2027")
    assert not c.validar(tok)


def test_regras_da_senha():
    assert senha_valida("123456789012")
    assert senha_valida("curta")
    assert senha_valida("Hipera#Monitor2026") is None
