"""
Câmeras de segurança pela rede (RTSP): câmera Wi-Fi (Yoosee etc.), câmera IP e NVR/DVR.

- Fica tudo em monitoramento/dados/cameras_rede.json, NESTE computador (fora do git).
  A senha da câmera precisa ficar guardada para o motor conseguir conectar; ela nunca volta
  para o navegador (o painel só vê "admin:•••").
- Só aceita endereço da rede local (192.168.x.x, 10.x.x.x, 172.16–31.x.x): a imagem não sai
  da loja e o motor não vira ponte para a internet.
"""
from __future__ import annotations

import ipaddress
import json
import os
import socket
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

# RTSP por TCP é bem mais estável no Wi-Fi (por UDP a imagem vem cinza/quebrada)
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")

import cv2  # noqa: E402

# caminho do vídeo por marca. {canal} = canal do NVR; fluxo: principal (HD) ou leve (sub-stream)
MARCAS = {
    "yoosee": {
        "nome": "Yoosee (câmera Wi-Fi)", "porta": 554, "usuario": "admin", "canal": False,
        "principal": "/onvif1", "leve": "/onvif2",
    },
    "intelbras": {
        "nome": "Intelbras / Dahua (NVR, DVR ou câmera IP)", "porta": 554, "usuario": "admin", "canal": True,
        "principal": "/cam/realmonitor?channel={canal}&subtype=0", "leve": "/cam/realmonitor?channel={canal}&subtype=1",
    },
    "hikvision": {
        "nome": "Hikvision (NVR, DVR ou câmera IP)", "porta": 554, "usuario": "admin", "canal": True,
        "principal": "/Streaming/Channels/{canal}01", "leve": "/Streaming/Channels/{canal}02",
    },
    "xm": {
        "nome": "iCSee / XMEye (câmera ou DVR genérico)", "porta": 554, "usuario": "admin", "canal": True,
        "principal": "/user={usuario}&password={senha}&channel={canal}&stream=0.sdp",
        "leve": "/user={usuario}&password={senha}&channel={canal}&stream=1.sdp",
    },
    "outro": {
        "nome": "Outra marca (digito o caminho)", "porta": 554, "usuario": "admin", "canal": False,
        "principal": "", "leve": "",
    },
}


class ErroCamera(ValueError):
    pass


def ip_local(ip: str) -> str:
    try:
        end = ipaddress.ip_address(ip.strip())
    except ValueError:
        raise ErroCamera("IP inválido. Exemplo: 192.168.0.25")
    if end.version != 4 or not end.is_private or end.is_loopback or end.is_link_local:
        raise ErroCamera("Use o IP da câmera na rede da loja (começa com 192.168, 10. ou 172.16–31).")
    return str(end)


def montar_url(c: dict, esconder_senha: bool = False) -> str:
    m = MARCAS.get(c["marca"]) or MARCAS["outro"]
    senha = "•••" if esconder_senha else c.get("senha", "")
    caminho = c.get("caminho") if c["marca"] == "outro" else m[c.get("fluxo", "principal")]
    caminho = (caminho or "").format(canal=int(c.get("canal") or 1), usuario=quote(c.get("usuario", ""), safe=""),
                                     senha="•••" if esconder_senha else quote(c.get("senha", ""), safe=""))
    if caminho and not caminho.startswith("/"):
        caminho = "/" + caminho
    usuario = c.get("usuario", "")
    cred = f"{quote(usuario, safe='')}:{senha if esconder_senha else quote(senha, safe='')}@" if usuario else ""
    return f"rtsp://{cred}{c['ip']}:{int(c.get('porta') or 554)}{caminho}"


def validar(dados: dict) -> dict:
    marca = dados.get("marca")
    if marca not in MARCAS:
        raise ErroCamera("Escolha a marca da câmera.")
    porta = int(dados.get("porta") or MARCAS[marca]["porta"])
    if not 1 <= porta <= 65535:
        raise ErroCamera("Porta inválida.")
    canal = int(dados.get("canal") or 1)
    if not 1 <= canal <= 64:
        raise ErroCamera("Canal inválido (1 a 64).")
    fluxo = dados.get("fluxo") or "principal"
    if fluxo not in ("principal", "leve"):
        raise ErroCamera("Qualidade inválida.")
    caminho = (dados.get("caminho") or "").strip()
    if marca == "outro" and (not caminho or any(ch in caminho for ch in " \n\r\t")):
        raise ErroCamera("Digite o caminho do vídeo (ex.: /live/ch0).")
    nome = (dados.get("nome") or "").strip()[:40] or MARCAS[marca]["nome"].split(" (")[0]
    return {
        "nome": nome, "marca": marca, "ip": ip_local(dados.get("ip") or ""), "porta": porta,
        "usuario": (dados.get("usuario") or "").strip()[:64], "senha": (dados.get("senha") or "")[:128],
        "canal": canal, "fluxo": fluxo, "caminho": caminho[:200],
    }


def abrir(url: str, timeout_ms: int = 8000):
    params = []
    if hasattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC"):
        params = [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, timeout_ms, cv2.CAP_PROP_READ_TIMEOUT_MSEC, timeout_ms]
    cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG, params) if params else cv2.VideoCapture(url, cv2.CAP_FFMPEG)
    try:
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    except Exception:
        pass
    return cap


def _porta_aberta(ip: str, porta: int, timeout: float = 1.5) -> bool:
    try:
        with socket.create_connection((ip, porta), timeout=timeout):
            return True
    except OSError:
        return False


def testar(c: dict, timeout_s: float = 12) -> dict:
    """Tenta pegar 1 quadro. Devolve {ok, resolucao} ou {ok: False, erro} com explicação simples."""
    if not _porta_aberta(c["ip"], c["porta"]):
        return {"ok": False, "erro": f"Nada respondeu em {c['ip']}:{c['porta']}. Confira se a câmera está ligada, "
                                     "no mesmo Wi-Fi/roteador do notebook e se o IP está certo."}
    resultado: dict = {"ok": False, "erro": "A câmera respondeu, mas não mandou imagem. Confira usuário, senha e a marca/caminho."}

    def tentar():
        cap = abrir(montar_url(c), int(timeout_s * 1000) - 2000)
        try:
            if not cap.isOpened():
                return
            for _ in range(20):
                lido, img = cap.read()
                if lido and img is not None:
                    h, w = img.shape[:2]
                    resultado.clear()
                    resultado.update({"ok": True, "resolucao": f"{w}x{h}"})
                    return
        finally:
            cap.release()

    t = threading.Thread(target=tentar, daemon=True)
    t.start()
    t.join(timeout_s)
    if t.is_alive():
        return {"ok": False, "erro": "A câmera demorou demais para mandar imagem. Tente a qualidade Leve ou confira a senha."}
    return resultado


def procurar(timeout: float = 0.35) -> list[dict]:
    """Procura na rede da loja aparelhos com porta de vídeo (RTSP 554) aberta. Só a rede local."""
    redes = set()
    try:
        import psutil
        for enderecos in psutil.net_if_addrs().values():
            for e in enderecos:
                if e.family == socket.AF_INET:
                    try:
                        ip = ipaddress.ip_address(e.address)
                    except ValueError:
                        continue
                    if ip.is_private and not ip.is_loopback and not ip.is_link_local:
                        redes.add(ipaddress.ip_network(f"{e.address}/24", strict=False))
    except Exception:
        pass
    alvos = [str(h) for r in redes for h in r.hosts()][:2048]

    def ver(ip):
        return ip if _porta_aberta(ip, 554, timeout) else None

    with ThreadPoolExecutor(max_workers=128) as ex:
        achados = [ip for ip in ex.map(ver, alvos) if ip]
    return [{"ip": ip, "porta": 554} for ip in sorted(achados, key=lambda x: tuple(int(p) for p in x.split(".")))]


class Cadastro:
    def __init__(self, arquivo: Path):
        self.arquivo = arquivo
        self._trava = threading.Lock()

    def _ler(self) -> list[dict]:
        if not self.arquivo.exists():
            return []
        try:
            return json.loads(self.arquivo.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            return []

    def _gravar(self, lista: list[dict]) -> None:
        self.arquivo.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.arquivo.with_suffix(".tmp")
        tmp.write_text(json.dumps(lista, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.arquivo)

    def todas(self) -> list[dict]:
        with self._trava:
            return self._ler()

    def obter(self, cid: str) -> dict | None:
        return next((c for c in self.todas() if c["id"] == cid), None)

    def publica(self, c: dict) -> dict:
        """O que o navegador pode ver (sem senha)."""
        return {"id": c["id"], "chave": c["id"], "nome": c["nome"], "marca": c["marca"], "ip": c["ip"], "porta": c["porta"],
                "usuario": c["usuario"], "canal": c["canal"], "fluxo": c["fluxo"], "caminho": c.get("caminho", ""),
                "endereco": montar_url(c, esconder_senha=True), "rede": True}

    def adicionar(self, c: dict) -> dict:
        with self._trava:
            lista = self._ler()
            if len(lista) >= 32:
                raise ErroCamera("Limite de 32 câmeras de rede.")
            novo = {**c, "id": f"rede-{uuid.uuid4().hex[:8]}", "criado_em": time.time()}
            lista.append(novo)
            self._gravar(lista)
            return novo

    def atualizar(self, cid: str, c: dict) -> dict:
        with self._trava:
            lista = self._ler()
            for i, atual in enumerate(lista):
                if atual["id"] == cid:
                    if not c.get("senha"):          # senha em branco = manter a que já estava
                        c = {**c, "senha": atual.get("senha", "")}
                    lista[i] = {**atual, **c, "id": cid}
                    self._gravar(lista)
                    return lista[i]
            raise ErroCamera("Câmera não encontrada.")

    def remover(self, cid: str) -> None:
        with self._trava:
            lista = self._ler()
            nova = [c for c in lista if c["id"] != cid]
            if len(nova) == len(lista):
                raise ErroCamera("Câmera não encontrada.")
            self._gravar(nova)
