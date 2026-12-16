"""
Configuração local do motor. Fica em monitoramento/dados/config.json (fora do git).

Nada aqui é segredo: a senha do módulo fica só como hash em dados/seguranca.json.
"""
from __future__ import annotations

import json
import threading
import uuid
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent          # .../monitoramento
DADOS = RAIZ / "dados"
MODELOS = RAIZ / "modelos"
ARQ_CONFIG = DADOS / "config.json"

PADRAO = {
    # false = o motor responde 503 em tudo (o resto do sistema continua normal)
    "modulo_ativo": True,
    # só escuta no próprio computador: ninguém da rede local acessa a câmera
    "host": "127.0.0.1",
    "porta": 8765,
    # endereços do painel que podem conversar com o motor
    "origens_permitidas": [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "https://hiperafarma.vercel.app",
    ],
    # minutos sem mexer no painel até o módulo bloquear de novo
    "bloqueio_inatividade_min": 15,
    # duração máxima de uma sessão desbloqueada (horas)
    "sessao_max_horas": 12,
    # modelo de detecção (YOLOX, licença Apache-2.0): yolox_nano | yolox_tiny | yolox_s
    "modelo": "yolox_tiny",
    # confiança mínima para considerar uma pessoa
    "confianca_pessoa": 0.45,
    # câmera
    "camera_largura": 1280,
    "camera_altura": 720,
    # imagem enviada ao painel (não é gravada em lugar nenhum)
    "stream_largura_max": 960,
    "stream_qualidade_jpeg": 72,
    "stream_fps_max": 15,
    # atendentes: cor(es) da camisa do uniforme (ex.: ["branco"]) — vazio = não usa uniforme
    "uniforme_cores": [],
    # segundos na área do balcão para considerar a pessoa atendente
    "balcao_min_s": 20,
    # compra provável: segundos mínimos no caixa (ou no atendimento) e perto de um atendente
    "venda_caixa_min_s": 5,
    "interacao_min_s": 2,
    # confiança mínima pra bolsa/sacola/mochila (quadro inteiro e no recorte "olhar de perto")
    "confianca_objeto": 0.3,
    "modelo_zoom": "yolox_s",
    "confianca_objeto_zoom": 0.35,
    "zoom_intervalo_s": 0.6,
    # retenção dos registros de teste no SQLite (dias)
    "retencao_dias": 7,
    # unidade desta fase: nunca uma farmácia real
    "unidade": {"id": "ambiente-testes", "nome": "Ambiente de testes"},
    # gerado na primeira execução; identifica este computador no futuro painel da rede
    "dispositivo_id": "",
}

_trava = threading.Lock()


def carregar() -> dict:
    DADOS.mkdir(parents=True, exist_ok=True)
    with _trava:
        cfg = dict(PADRAO)
        if ARQ_CONFIG.exists():
            try:
                cfg.update(json.loads(ARQ_CONFIG.read_text(encoding="utf-8")))
            except json.JSONDecodeError:
                pass
        if not cfg.get("dispositivo_id"):
            cfg["dispositivo_id"] = f"disp-{uuid.uuid4().hex[:12]}"
        ARQ_CONFIG.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
        return cfg


def salvar(cfg: dict) -> None:
    with _trava:
        ARQ_CONFIG.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
