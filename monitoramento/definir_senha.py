"""
Define ou troca a senha do Monitoramento Inteligente (a 2ª senha, além do login de admin).

    .venv\\Scripts\\python definir_senha.py

A senha é digitada no terminal (não aparece na tela) e só o hash é salvo em dados/seguranca.json.
Trocar a senha desconecta quem estiver com o módulo aberto.
"""
from getpass import getpass

from motor.config import DADOS, carregar
from motor.seguranca import Cofre, senha_valida


def main():
    cfg = carregar()
    cofre = Cofre(DADOS / "seguranca.json", cfg["bloqueio_inatividade_min"], cfg["sessao_max_horas"])
    if cofre.senha_configurada():
        print("Já existe uma senha. Para trocar, digite a senha atual.")
        atual = getpass("Senha atual: ")
        token, msg = cofre.desbloquear(atual)
        if not token:
            print(msg)
            return 1
    while True:
        nova = getpass("Nova senha do Monitoramento (mín. 10 caracteres): ")
        problema = senha_valida(nova)
        if problema:
            print(problema)
            continue
        if getpass("Repita a nova senha: ") != nova:
            print("As senhas não conferem. Tente de novo.")
            continue
        break
    cofre.definir_senha(nova)
    print("Senha salva (só o hash). Pode abrir o Monitoramento no painel.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
