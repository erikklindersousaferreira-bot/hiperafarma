"""
Segunda senha do módulo (além do login de administrador do sistema).

- Guardada só como hash PBKDF2-HMAC-SHA256 (600 mil iterações + sal aleatório) em dados/seguranca.json.
- Definida/alterada pelo terminal (definir_senha.py), nunca pelo código nem pelo navegador.
- Tentativas erradas travam o desbloqueio por um tempo que dobra a cada nova trava (até 30 min),
  e a trava sobrevive a reiniciar o motor.
- Sessão: token aleatório que só existe na memória do motor (guardamos o hash dele).
  Expira por inatividade e por tempo máximo. Reiniciar o motor derruba todas as sessões.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import threading
import time
from dataclasses import dataclass
from pathlib import Path

ITERACOES = 600_000
MAX_TENTATIVAS = 5
TRAVA_INICIAL_S = 60
TRAVA_MAX_S = 30 * 60


def gerar_hash(senha: str, sal: bytes | None = None, iteracoes: int = ITERACOES) -> dict:
    sal = sal or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", senha.encode("utf-8"), sal, iteracoes)
    return {"algoritmo": "pbkdf2_sha256", "iteracoes": iteracoes, "sal": sal.hex(), "hash": dk.hex()}


def conferir(senha: str, registro: dict) -> bool:
    try:
        sal = bytes.fromhex(registro["sal"])
        esperado = bytes.fromhex(registro["hash"])
        dk = hashlib.pbkdf2_hmac("sha256", senha.encode("utf-8"), sal, int(registro["iteracoes"]))
    except (KeyError, ValueError):
        return False
    return hmac.compare_digest(dk, esperado)


def senha_valida(senha: str) -> str | None:
    """Retorna o problema da senha nova, ou None se estiver boa."""
    if len(senha) < 10:
        return "Use pelo menos 10 caracteres."
    if senha.isdigit():
        return "Não use só números."
    if len(set(senha)) < 5:
        return "Senha repetitiva demais."
    return None


@dataclass
class Sessao:
    criada: float
    ultima_atividade: float


class Cofre:
    """Senha, travas de tentativa e sessões. Um por processo do motor."""

    def __init__(self, arquivo: Path, inatividade_min: float, sessao_max_horas: float, relogio=time.time):
        self.arquivo = arquivo
        self.inatividade_s = inatividade_min * 60
        self.max_s = sessao_max_horas * 3600
        self.relogio = relogio
        self._trava = threading.Lock()
        self._sessoes: dict[str, Sessao] = {}

    # ---- arquivo -------------------------------------------------------------
    def _ler(self) -> dict:
        if not self.arquivo.exists():
            return {}
        try:
            return json.loads(self.arquivo.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return {}

    def _gravar(self, dados: dict) -> None:
        self.arquivo.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.arquivo.with_suffix(".tmp")
        tmp.write_text(json.dumps(dados, indent=2), encoding="utf-8")
        tmp.replace(self.arquivo)

    def senha_configurada(self) -> bool:
        return "senha" in self._ler()

    def definir_senha(self, nova: str) -> None:
        with self._trava:
            dados = self._ler()
            dados["senha"] = gerar_hash(nova)
            dados["alterada_em"] = int(self.relogio())
            dados["falhas"] = 0
            dados["travado_ate"] = 0
            dados["proxima_trava_s"] = TRAVA_INICIAL_S
            self._gravar(dados)
            self._sessoes.clear()  # senha nova derruba quem estava dentro

    # ---- desbloqueio -----------------------------------------------------------
    def desbloquear(self, senha: str) -> tuple[str | None, str]:
        """Retorna (token, mensagem). Token None = recusado."""
        with self._trava:
            dados = self._ler()
            agora = self.relogio()
            if "senha" not in dados:
                return None, "Senha do módulo ainda não configurada. Rode definir_senha no computador do motor."
            travado_ate = float(dados.get("travado_ate", 0))
            if agora < travado_ate:
                return None, f"Muitas tentativas erradas. Tente de novo em {int(travado_ate - agora) + 1} s."
            if conferir(senha, dados["senha"]):
                dados["falhas"] = 0
                dados["proxima_trava_s"] = TRAVA_INICIAL_S
                self._gravar(dados)
                token = secrets.token_urlsafe(32)
                self._sessoes[self._h(token)] = Sessao(agora, agora)
                return token, "ok"
            falhas = int(dados.get("falhas", 0)) + 1
            dados["falhas"] = falhas
            msg = "Senha incorreta."
            if falhas >= MAX_TENTATIVAS:
                espera = int(dados.get("proxima_trava_s", TRAVA_INICIAL_S))
                dados["travado_ate"] = agora + espera
                dados["proxima_trava_s"] = min(espera * 2, TRAVA_MAX_S)
                dados["falhas"] = 0
                msg = f"Muitas tentativas erradas. Desbloqueio travado por {espera} s."
            self._gravar(dados)
            return None, msg

    # ---- sessões ---------------------------------------------------------------
    @staticmethod
    def _h(token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def validar(self, token: str | None, atividade: bool = False) -> bool:
        if not token:
            return False
        with self._trava:
            agora = self.relogio()
            s = self._sessoes.get(self._h(token))
            if not s:
                return False
            if agora - s.ultima_atividade > self.inatividade_s or agora - s.criada > self.max_s:
                del self._sessoes[self._h(token)]
                return False
            if atividade:
                s.ultima_atividade = agora
            return True

    def bloquear(self, token: str | None) -> None:
        if token:
            with self._trava:
                self._sessoes.pop(self._h(token), None)

    def restante_s(self, token: str) -> int:
        with self._trava:
            s = self._sessoes.get(self._h(token))
            if not s:
                return 0
            return max(0, int(self.inatividade_s - (self.relogio() - s.ultima_atividade)))
