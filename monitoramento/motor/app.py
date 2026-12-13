"""
API local do motor (FastAPI). Escuta só em 127.0.0.1 — a câmera nunca sai do computador.

Sem senha do módulo (desbloqueio) nada funciona além de /api/saude.
Origem do navegador conferida em toda chamada e no WebSocket.
"""
from __future__ import annotations

import asyncio
import json
import os
import statistics
import time
from contextlib import asynccontextmanager

import psutil
from fastapi import Depends, FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from . import VERSAO
from .banco import Banco
from .camera import listar_cameras
from .config import DADOS, MODELOS, carregar, salvar
from .detector import Detector
from .pipeline import Pipeline
from .seguranca import Cofre
from .zonas import TIPOS

CFG = carregar()
COFRE = Cofre(DADOS / "seguranca.json", CFG["bloqueio_inatividade_min"], CFG["sessao_max_horas"])
ORIGENS = set(CFG["origens_permitidas"])


def escolher_modelo() -> str:
    pedido = CFG.get("modelo", "auto")
    if pedido != "auto" and (MODELOS / f"{pedido}.onnx").exists():
        return pedido
    # sem placa de vídeo: computador com 6+ núcleos aguenta o tiny; abaixo disso, o nano
    nucleos = os.cpu_count() or 2
    preferido = "yolox_tiny" if nucleos >= 6 else "yolox_nano"
    for nome in (preferido, "yolox_tiny", "yolox_nano", "yolox_s"):
        if (MODELOS / f"{nome}.onnx").exists():
            return nome
    raise SystemExit("Nenhum modelo em monitoramento/modelos. Rode: python baixar_modelo.py")


ESTADO: dict = {"pipeline": None, "banco": None, "inicio": time.time(), "ws": 0, "ws_ultimo_envio": 0.0}


@asynccontextmanager
async def ciclo(app: FastAPI):
    banco = Banco(DADOS / "monitoramento.db")
    banco.preparar_unidade(CFG["unidade"], CFG["dispositivo_id"])
    banco.limpar_antigos(int(CFG["retencao_dias"]))
    detector = Detector(MODELOS / f"{escolher_modelo()}.onnx", threads=CFG.get("threads_ia") or None)
    ESTADO["banco"] = banco
    ESTADO["pipeline"] = Pipeline(CFG, banco, detector)
    yield
    ESTADO["pipeline"].encerrar()


app = FastAPI(title="Motor IA — Monitoramento Inteligente", version=VERSAO, lifespan=ciclo, docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(ORIGENS),
    allow_methods=["GET", "POST", "PUT"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def guarda(request: Request, call_next):
    # página pública (https) acessando o computador local: Chrome pede essa permissão no preflight
    if request.method == "OPTIONS":
        resp = await call_next(request)
        if request.headers.get("access-control-request-private-network"):
            resp.headers["Access-Control-Allow-Private-Network"] = "true"
        return resp
    origem = request.headers.get("origin")
    if origem and origem not in ORIGENS:
        return JSONResponse({"detail": "Origem não autorizada."}, status_code=403)
    if not CFG["modulo_ativo"] and request.url.path != "/api/saude":
        return JSONResponse({"detail": "Módulo desativado neste computador."}, status_code=503)
    return await call_next(request)


def _token(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


def autorizado(authorization: str | None = Header(None)) -> str:
    tok = _token(authorization)
    if not COFRE.validar(tok):
        raise HTTPException(401, "Módulo bloqueado. Digite a senha do Monitoramento.")
    return tok


def pipe() -> Pipeline:
    return ESTADO["pipeline"]


# ---- público -----------------------------------------------------------------------
@app.get("/api/saude")
def saude():
    return {
        "ok": True,
        "versao": VERSAO,
        "modulo_ativo": CFG["modulo_ativo"],
        "senha_configurada": COFRE.senha_configurada(),
        "unidade": CFG["unidade"]["nome"],
    }


class PedidoSenha(BaseModel):
    senha: str


@app.post("/api/auth/desbloquear")
def desbloquear(p: PedidoSenha):
    token, msg = COFRE.desbloquear(p.senha[:200])
    if not token:
        raise HTTPException(401, msg)
    return {"token": token, "inatividade_min": CFG["bloqueio_inatividade_min"]}


# ---- protegido ---------------------------------------------------------------------
@app.post("/api/auth/atividade")
def atividade(authorization: str | None = Header(None)):
    tok = _token(authorization)
    if not COFRE.validar(tok, atividade=True):
        raise HTTPException(401, "Módulo bloqueado.")
    return {"restante_s": COFRE.restante_s(tok)}


@app.post("/api/auth/bloquear")
def bloquear(tok: str = Depends(autorizado)):
    COFRE.bloquear(tok)
    return {"ok": True}


@app.get("/api/cameras")
def cameras(_: str = Depends(autorizado)):
    p = pipe()
    em_uso = p.camera_atual
    lista = listar_cameras() if em_uso is None else []
    if em_uso is not None:  # câmera ocupada pelo próprio motor: não dá pra testar de novo
        lista = [{"indice": em_uso, "nome": "Câmera integrada" if em_uso == 0 else f"Câmera {em_uso}", "resolucao": p.status()["resolucao"], "em_uso": True}]
    return {"cameras": lista}


class PedidoCamera(BaseModel):
    camera: int = 0


@app.post("/api/monitoramento/iniciar")
def iniciar(p: PedidoCamera, _: str = Depends(autorizado)):
    if p.camera < 0 or p.camera > 9:
        raise HTTPException(400, "Câmera inválida.")
    pipe().iniciar(p.camera)
    return pipe().status()


@app.post("/api/monitoramento/pausar")
def pausar(_: str = Depends(autorizado)):
    pipe().pausar()
    return pipe().status()


@app.post("/api/monitoramento/retomar")
def retomar(_: str = Depends(autorizado)):
    pipe().retomar()
    return pipe().status()


@app.post("/api/monitoramento/encerrar")
def encerrar(_: str = Depends(autorizado)):
    pipe().encerrar()
    return pipe().status()


@app.get("/api/status")
def status(_: str = Depends(autorizado)):
    return pipe().status()


@app.get("/api/eventos")
def eventos(_: str = Depends(autorizado)):
    return {"ao_vivo": list(pipe().eventos_ao_vivo)[::-1], "historico": ESTADO["banco"].eventos_recentes(50)}


@app.get("/api/diagnostico")
def diagnostico(_: str = Depends(autorizado)):
    proc = psutil.Process()
    st = pipe().status()
    return {
        **st,
        "cpu_sistema_pct": psutil.cpu_percent(interval=None),
        "cpu_motor_pct": round(proc.cpu_percent(interval=None) / max(1, psutil.cpu_count() or 1), 1),
        "memoria_motor_mb": round(proc.memory_info().rss / 1_048_576),
        "memoria_sistema_pct": psutil.virtual_memory().percent,
        "gpu": "Não disponível (sem placa NVIDIA)" if not st["processador_ia"].startswith("GPU") else "CUDA ativa",
        "painel_conectado": ESTADO["ws"] > 0,
        "ultimo_envio_s": round(time.time() - ESTADO["ws_ultimo_envio"], 1) if ESTADO["ws_ultimo_envio"] else None,
        "motor_ligado_ha_s": int(time.time() - ESTADO["inicio"]),
        "versao": VERSAO,
        "dispositivo": CFG["dispositivo_id"],
        "unidade": CFG["unidade"]["nome"],
    }


# ---- zonas -----------------------------------------------------------------------------
CORES_VALIDAS = {"preto", "branco", "cinza", "vermelho", "laranja", "amarelo", "verde", "azul", "roxo", "rosa", "marrom"}


def _camera_id(indice: int) -> str:
    if indice < 0 or indice > 9:
        raise HTTPException(400, "Câmera inválida.")
    return ESTADO["banco"].camera(CFG["dispositivo_id"], indice, "Câmera integrada" if indice == 0 else f"Câmera {indice}")


class ZonaIn(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    tipo: str
    nome: str = Field(min_length=1, max_length=40)
    cor: str | None = Field(None, max_length=9)
    pontos: list[list[float]]
    lado_dentro: int = 1
    ativa: bool = True


class ZonasIn(BaseModel):
    zonas: list[ZonaIn] = Field(max_length=30)


@app.get("/api/zonas")
def ler_zonas(camera: int = 0, _: str = Depends(autorizado)):
    return {"camera": camera, "zonas": ESTADO["banco"].zonas(_camera_id(camera))}


@app.put("/api/zonas")
def gravar_zonas(dados: ZonasIn, camera: int = 0, _: str = Depends(autorizado)):
    vistos = set()
    for z in dados.zonas:
        if z.tipo not in TIPOS:
            raise HTTPException(400, f"Tipo de zona inválido: {z.tipo}")
        if z.id in vistos:
            raise HTTPException(400, "Zona repetida.")
        vistos.add(z.id)
        precisa = 2 if z.tipo == "porta" else 3
        if len(z.pontos) < precisa or len(z.pontos) > (2 if z.tipo == "porta" else 40):
            raise HTTPException(400, f"“{z.nome}”: {'a porta é uma linha de 2 pontos' if z.tipo == 'porta' else 'a área precisa de 3 a 40 pontos'}.")
        if any(len(p) != 2 or not (0 <= p[0] <= 1 and 0 <= p[1] <= 1) for p in z.pontos):
            raise HTTPException(400, f"“{z.nome}”: ponto fora da imagem.")
        if z.lado_dentro not in (1, -1):
            raise HTTPException(400, "Lado de dentro inválido.")
    lista = [z.model_dump() for z in dados.zonas]
    cid = _camera_id(camera)
    ESTADO["banco"].salvar_zonas(cid, lista)
    p = pipe()
    if p.camera_id == cid:
        p.aplicar_zonas(lista)  # vale na hora, sem reiniciar
    return {"ok": True, "zonas": ESTADO["banco"].zonas(cid)}


@app.get("/api/quadro")
def quadro(_: str = Depends(autorizado)):
    """Foto atual da câmera, só para desenhar as zonas. Fica só na memória do navegador."""
    pac = pipe().pacote()
    if not pac:
        raise HTTPException(409, "Inicie a câmera na aba Ao vivo para desenhar as zonas em cima da imagem.")
    return Response(pac.jpeg, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


# ---- atendentes -----------------------------------------------------------------------
class ConfigAtendentes(BaseModel):
    uniforme_cores: list[str] = Field(default_factory=list, max_length=4)
    balcao_min_s: int = Field(20, ge=5, le=600)


@app.get("/api/config/atendentes")
def ler_atendentes(_: str = Depends(autorizado)):
    return {"uniforme_cores": CFG.get("uniforme_cores", []), "balcao_min_s": CFG.get("balcao_min_s", 20),
            "cores_disponiveis": sorted(CORES_VALIDAS)}


@app.put("/api/config/atendentes")
def gravar_atendentes(c: ConfigAtendentes, _: str = Depends(autorizado)):
    if any(x not in CORES_VALIDAS for x in c.uniforme_cores):
        raise HTTPException(400, "Cor inválida.")
    CFG["uniforme_cores"], CFG["balcao_min_s"] = c.uniforme_cores, c.balcao_min_s
    salvar(CFG)
    pipe().aplicar_config_atendentes()
    return ler_atendentes(_)


class PedidoTipo(BaseModel):
    tipo: str | None = None   # "atendente" | "cliente" | None (volta pro automático)


@app.post("/api/pessoas/{cliente}/tipo")
def marcar_pessoa(cliente: int, p: PedidoTipo, _: str = Depends(autorizado)):
    if p.tipo not in (None, "atendente", "cliente"):
        raise HTTPException(400, "Tipo inválido.")
    if not pipe().analise.marcar(cliente, p.tipo):
        raise HTTPException(404, "Essa pessoa não está mais na imagem.")
    return {"ok": True, **pipe().analise.estado_pessoa(cliente)}


# ---- visitas e visão geral ---------------------------------------------------------------
def _dia(dia: str | None) -> tuple[float, float]:
    try:
        base = time.mktime(time.strptime(dia, "%Y-%m-%d")) if dia else time.mktime(time.strptime(time.strftime("%Y-%m-%d"), "%Y-%m-%d"))
    except ValueError:
        raise HTTPException(400, "Data inválida (use AAAA-MM-DD).")
    return base, base + 86400 - 0.001


@app.get("/api/visitas")
def visitas(dia: str | None = None, status: str | None = None, atendentes: bool = False, _: str = Depends(autorizado)):
    if status not in (None, "concluida", "em_andamento", "inconclusiva"):
        raise HTTPException(400, "Status inválido.")
    a, b = _dia(dia)
    return {"visitas": ESTADO["banco"].visitas(a, b, status, incluir_atendentes=atendentes)}


@app.get("/api/visitas/{vid}")
def visita(vid: int, _: str = Depends(autorizado)):
    v = ESTADO["banco"].visita(vid)
    if not v:
        raise HTTPException(404, "Visita não encontrada.")
    return v


@app.get("/api/visao-geral")
def visao_geral(dia: str | None = None, _: str = Depends(autorizado)):
    a, b = _dia(dia)
    todas = ESTADO["banco"].visitas(a, b, limite=100000)
    concl = [v for v in todas if v["status"] == "concluida"]
    perm = [v["permanencia_s"] for v in concl if v["permanencia_s"] is not None]

    def media(xs):
        return round(sum(xs) / len(xs), 1) if xs else None

    por_hora = [{"hora": h, "entradas": 0, "saidas": 0} for h in range(24)]
    for v in todas:
        if v["entrada"] and a <= v["entrada"] <= b:
            por_hora[time.localtime(v["entrada"]).tm_hour]["entradas"] += 1
        if v["saida"] and a <= v["saida"] <= b:
            por_hora[time.localtime(v["saida"]).tm_hour]["saidas"] += 1
    p = pipe()
    return {
        "dia": time.strftime("%Y-%m-%d", time.localtime(a)),
        "ao_vivo": p.analise.contadores() if p.estado != "parado" else None,
        "entradas": sum(1 for v in todas if v["entrada"]),
        "saidas": sum(1 for v in todas if v["saida"]),
        "visitas_concluidas": len(concl),
        "visitas_em_andamento": sum(1 for v in todas if v["status"] == "em_andamento"),
        "visitas_inconclusivas": sum(1 for v in todas if v["status"] == "inconclusiva"),
        "passaram_caixa": sum(1 for v in todas if v["passou_caixa"]),
        "permanencia_media_s": media(perm),
        "permanencia_mediana_s": round(statistics.median(perm), 1) if perm else None,
        "permanencia_maior_s": max(perm) if perm else None,
        "caixa_medio_s": media([v["t_caixa"] for v in concl if v["passou_caixa"] and v["t_caixa"] > 0]),
        "atendimento_medio_s": media([v["t_atendimento"] for v in concl if v["passou_atendimento"] and v["t_atendimento"] > 0]),
        "fila_medio_s": media([v["t_fila"] for v in concl if v["passou_fila"] and v["t_fila"] > 0]),
        "por_hora": por_hora,
        "zonas_configuradas": len(ESTADO["banco"].zonas(p.camera_id)) if p.camera_id else None,
    }


# ---- vídeo ao vivo -------------------------------------------------------------------
@app.websocket("/ws/ao-vivo")
async def ao_vivo(ws: WebSocket):
    origem = ws.headers.get("origin")
    if origem and origem not in ORIGENS:
        await ws.close(code=4403)
        return
    if not CFG["modulo_ativo"]:
        await ws.close(code=4503)
        return
    await ws.accept()
    try:
        # 1ª mensagem tem que ser o token (nunca na URL, pra não aparecer em log)
        msg = await asyncio.wait_for(ws.receive_text(), timeout=5)
        tok = json.loads(msg).get("token")
    except Exception:
        await ws.close(code=4401)
        return
    if not COFRE.validar(tok):
        await ws.close(code=4401)
        return
    ESTADO["ws"] += 1
    intervalo = 1.0 / float(CFG["stream_fps_max"])
    ultimo = -1
    ultimo_check = time.monotonic()
    ultimo_evento = 0.0
    try:
        while True:
            if time.monotonic() - ultimo_check > 5:
                ultimo_check = time.monotonic()
                if not COFRE.validar(tok):  # bloqueou por inatividade: corta o vídeo
                    await ws.send_text(json.dumps({"tipo": "bloqueado"}))
                    await ws.close(code=4401)
                    return
            p = pipe()
            pac = p.pacote()
            if pac and pac.numero != ultimo:
                ultimo = pac.numero
                meta = dict(pac.meta)
                evs = [e for e in p.eventos_ao_vivo if e["t"] > ultimo_evento]
                if evs:
                    ultimo_evento = evs[-1]["t"]
                    meta["eventos"] = evs
                await ws.send_text(json.dumps(meta, ensure_ascii=False))
                await ws.send_bytes(pac.jpeg)
                ESTADO["ws_ultimo_envio"] = time.time()
            elif not pac:
                await ws.send_text(json.dumps({"tipo": "status", **p.status()}, ensure_ascii=False))
                await asyncio.sleep(0.5)
                continue
            await asyncio.sleep(intervalo)
    except Exception:  # painel fechou a aba / recarregou: normal, sem erro no terminal
        pass
    finally:
        ESTADO["ws"] -= 1
