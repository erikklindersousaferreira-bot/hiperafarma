"""
Câmeras de segurança pela rede (RTSP): câmera Wi-Fi (Yoosee etc.), câmera IP e NVR/DVR.

- Fica tudo em monitoramento/dados/cameras_rede.json, NESTE computador (fora do git).
  A senha da câmera precisa ficar guardada para o motor conseguir conectar; ela nunca volta
  para o navegador (o painel só vê "admin:•••").
- Só aceita endereço da rede local (192.168.x.x, 10.x.x.x, 172.16–31.x.x): a imagem não sai
  da loja e o motor não vira ponte para a internet.
"""
from __future__ import annotations

import base64
import hashlib
import ipaddress
import json
import re
import os
import socket
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

# RTSP por TCP é mais estável no Wi-Fi; algumas câmeras (ex.: Yoosee) só mandam por UDP.
# O teste descobre qual funciona e guarda em "transporte". A opção do FFmpeg é global do processo,
# então a troca é feita com trava, só no momento de abrir.
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")
_TRAVA_ABRIR = threading.Lock()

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


# câmeras de 2 lentes (ex.: Yoosee dupla) mandam as duas imagens grudadas num quadro só
RECORTES = ("inteira", "cima", "baixo", "esquerda", "direita")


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


def caminho_video(c: dict, esconder_senha: bool = False) -> str:
    m = MARCAS.get(c["marca"]) or MARCAS["outro"]
    caminho = c.get("caminho") if c["marca"] == "outro" else m[c.get("fluxo", "principal")]
    caminho = (caminho or "").format(canal=int(c.get("canal") or 1), usuario=quote(c.get("usuario", ""), safe=""),
                                     senha="•••" if esconder_senha else quote(c.get("senha", ""), safe=""))
    if caminho and not caminho.startswith("/"):
        caminho = "/" + caminho
    return caminho


def montar_url(c: dict, esconder_senha: bool = False) -> str:
    usuario = c.get("usuario", "")
    senha = "•••" if esconder_senha else quote(c.get("senha", ""), safe="")
    cred = f"{quote(usuario, safe='')}:{senha}@" if usuario else ""
    return f"rtsp://{cred}{c['ip']}:{int(c.get('porta') or 554)}{caminho_video(c, esconder_senha)}"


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
    transporte = dados.get("transporte") or "tcp"
    recorte = dados.get("recorte") or "inteira"
    if recorte not in RECORTES:
        raise ErroCamera("Parte da imagem inválida.")
    if transporte not in ("tcp", "udp", "proprio"):
        raise ErroCamera("Transporte inválido.")
    if fluxo not in ("principal", "leve"):
        raise ErroCamera("Qualidade inválida.")
    caminho = (dados.get("caminho") or "").strip()
    if marca == "outro" and (not caminho or any(ch in caminho for ch in " \n\r\t")):
        raise ErroCamera("Digite o caminho do vídeo (ex.: /live/ch0).")
    nome = (dados.get("nome") or "").strip()[:40] or MARCAS[marca]["nome"].split(" (")[0]
    return {
        "nome": nome, "marca": marca, "ip": ip_local(dados.get("ip") or ""), "porta": porta,
        "usuario": (dados.get("usuario") or "").strip()[:64], "senha": (dados.get("senha") or "")[:128],
        "canal": canal, "fluxo": fluxo, "caminho": caminho[:200], "transporte": transporte, "recorte": recorte,
    }


class CapturaAV:
    """Leitor RTSP com PyAV (FFmpeg). Mesma "cara" do cv2.VideoCapture: isOpened/read/release.
    Vantagem: guarda a mensagem de erro real (ex.: 400 Bad Request, codec não suportado)."""

    def __init__(self, url: str, transporte: str = "tcp", timeout_s: float = 8):
        import av
        import av.logging
        av.logging.set_level(av.logging.WARNING)
        self.erro: str | None = None
        self._c = None
        self._it = None
        self._logs = av.logging.Capture()
        try:
            with self._logs:
                self._abrir(av, url, transporte, timeout_s)
        except Exception as e:
            motivo = " | ".join(m.strip() for _n, _o, m in list(self._logs.logs)[-2:] if m.strip())
            self.erro = _erro_curto(e) if not motivo else _erro_curto(Exception(motivo))
            self.release()

    def _abrir(self, av, url, transporte, timeout_s):
        if True:
            self._c = av.open(url, options={
                "rtsp_transport": transporte, "timeout": str(int(timeout_s * 1_000_000)),
                "fflags": "nobuffer", "flags": "low_delay", "max_delay": "500000", "allowed_media_types": "video",
                # algumas câmeras baratas só conversam direito com o "jeito VLC"
                "user_agent": "LibVLC/3.0.20 (LIVE555 Streaming Media v2016.11.28)",
            }, timeout=(timeout_s, timeout_s))
            v = self._c.streams.video[0]
            v.thread_type = "AUTO"
            self._it = self._c.decode(v)

    def isOpened(self) -> bool:
        return self._it is not None

    def read(self):
        if self._it is None:
            return False, None
        try:
            return True, next(self._it).to_ndarray(format="bgr24")
        except StopIteration:
            self.erro = "a câmera encerrou o vídeo"
        except Exception as e:
            self.erro = _erro_curto(e)
        return False, None

    def set(self, *_a):
        return False

    def release(self) -> None:
        try:
            if self._c is not None:
                self._c.close()
        except Exception:
            pass
        self._c = None


def _erro_curto(e: Exception) -> str:
    msg = re.sub(r"rtsp://[^@\s']*@", "rtsp://", str(e))   # nunca mostra senha
    nome = "" if type(e) is Exception else f"{type(e).__name__}: "
    return f"{nome}{msg}"[:180]


def _tem_av() -> bool:
    try:
        import av  # noqa: F401
        return True
    except Exception:
        return False


def abrir(url: str, timeout_ms: int = 8000, transporte: str = "tcp"):
    if transporte == "proprio":   # leitor próprio (câmeras que o FFmpeg não abre, ex.: Yoosee)
        from .rtsp_proprio import LeitorRTSP
        return LeitorRTSP(url, timeout_ms / 1000)
    if _tem_av():
        return CapturaAV(url, transporte, timeout_ms / 1000)
    params = []
    if hasattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC"):
        params = [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, timeout_ms, cv2.CAP_PROP_READ_TIMEOUT_MSEC, timeout_ms]
    with _TRAVA_ABRIR:
        os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = f"rtsp_transport;{'udp' if transporte == 'udp' else 'tcp'}"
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


# ---- diagnóstico RTSP (sem vídeo): descobre se o erro é senha ou caminho -------------------
CAMINHOS_COMUNS = [
    "/onvif1", "/onvif2", "/live/ch00_0", "/live/ch00_1", "/11", "/12",
    "/cam/realmonitor?channel=1&subtype=0", "/Streaming/Channels/101", "/h264/ch1/main/av_stream",
    "/user={usuario}&password={senha}&channel=1&stream=0.sdp", "/stream1", "/live", "/h264Preview_01_main",
    "/media/video1", "/ch0_0.h264", "/",
]


def _rtsp_ler(sk) -> tuple[int, dict]:
    dados = b""
    while b"\r\n\r\n" not in dados and len(dados) < 16384:
        parte = sk.recv(4096)
        if not parte:
            break
        dados += parte
    texto = dados.decode("latin-1")
    cab = {"_linha": texto.split("\r\n", 1)[0][:80]}
    m = re.match(r"RTSP/1\.\d\s+(\d{3})", texto)
    for linha in texto.split("\r\n")[1:]:
        if ":" in linha:
            k, v = linha.split(":", 1)
            cab.setdefault(k.strip().lower(), v.strip())
    return (int(m.group(1)) if m else 0), cab


def _rtsp_enviar(sk, url: str, cseq: int, cabecalhos: dict) -> None:
    linhas = [f"DESCRIBE {url} RTSP/1.0", f"CSeq: {cseq}", "Accept: application/sdp", "User-Agent: LibVLC/3.0.20 (LIVE555 Streaming Media v2016.11.28)"]
    linhas += [f"{k}: {v}" for k, v in cabecalhos.items()]
    sk.sendall(("\r\n".join(linhas) + "\r\n\r\n").encode())


def rtsp_describe(c: dict, caminho: str | None = None, log: list | None = None) -> int:
    """Código RTSP do caminho (200 ok, 401 senha, 404 caminho...). 0 = não respondeu direito.
    O pedido com senha vai na MESMA conexão (muitas câmeras só aceitam assim)."""
    alvo = c if caminho is None else {**c, "marca": "outro", "caminho": caminho}
    url_sem = f"rtsp://{c['ip']}:{int(c['porta'])}{caminho_video(alvo)}"

    def anotar(cod, cab, etapa):
        if log is not None:
            log.append({"caminho": caminho_video(alvo, esconder_senha=True), "etapa": etapa, "codigo": cod,
                        "resposta": (cab or {}).get("_linha", ""), "servidor": (cab or {}).get("server", "")})
        return cod

    try:
        with socket.create_connection((c["ip"], c["porta"]), timeout=4) as sk:
            sk.settimeout(4)
            _rtsp_enviar(sk, url_sem, 1, {})
            cod, cab = _rtsp_ler(sk)
            if cod != 401:
                return anotar(cod, cab, "sem senha")
            aut = cab.get("www-authenticate", "")
            usuario, senha = c.get("usuario", ""), c.get("senha", "")
            if aut.lower().startswith("digest"):
                campos = dict(re.findall(r'(\w+)="?([^",]*)"?', aut))
                realm, nonce = campos.get("realm", ""), campos.get("nonce", "")
                ha1 = hashlib.md5(f"{usuario}:{realm}:{senha}".encode()).hexdigest()
                ha2 = hashlib.md5(f"DESCRIBE:{url_sem}".encode()).hexdigest()
                resp = hashlib.md5(f"{ha1}:{nonce}:{ha2}".encode()).hexdigest()
                hdr = f'Digest username="{usuario}", realm="{realm}", nonce="{nonce}", uri="{url_sem}", response="{resp}"'
            else:
                hdr = "Basic " + base64.b64encode(f"{usuario}:{senha}".encode()).decode()
            _rtsp_enviar(sk, url_sem, 2, {"Authorization": hdr})
            cod, cab = _rtsp_ler(sk)
            if cod == 0:  # câmera fechou a conexão: tenta numa nova
                with socket.create_connection((c["ip"], c["porta"]), timeout=4) as sk2:
                    sk2.settimeout(4)
                    _rtsp_enviar(sk2, url_sem, 2, {"Authorization": hdr})
                    cod, cab = _rtsp_ler(sk2)
            return anotar(cod, cab, f"com senha ({'digest' if aut.lower().startswith('digest') else 'basic'})")
    except OSError as e:
        if log is not None:
            log.append({"caminho": caminho_video(alvo, esconder_senha=True), "etapa": "conexão", "codigo": 0,
                        "resposta": type(e).__name__, "servidor": ""})
        return 0


# ---- ONVIF: pergunta pra própria câmera qual é o endereço do vídeo ---------------------------
def _onvif_post(url: str, corpo: str, usuario: str, senha: str, timeout: float = 4) -> str:
    import datetime
    import urllib.request
    nonce = os.urandom(16)
    criado = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    digest = base64.b64encode(hashlib.sha1(nonce + criado.encode() + senha.encode()).digest()).decode()
    seg = (f'<s:Header><Security s:mustUnderstand="1" xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">'
           f'<UsernameToken><Username>{usuario}</Username>'
           f'<Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">{digest}</Password>'
           f'<Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">{base64.b64encode(nonce).decode()}</Nonce>'
           f'<Created xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">{criado}</Created>'
           f'</UsernameToken></Security></s:Header>')
    xml = f'<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">{seg}<s:Body>{corpo}</s:Body></s:Envelope>'
    req = urllib.request.Request(url, data=xml.encode(), headers={"Content-Type": "application/soap+xml; charset=utf-8"})
    abridor = urllib.request.build_opener(urllib.request.ProxyHandler({}))   # rede local: nunca pelo proxy
    try:
        with abridor.open(req, timeout=timeout) as r:
            return r.read().decode("utf-8", "replace")
    except Exception as e:  # HTTPError também traz corpo (ex.: NotAuthorized)
        corpo_erro = getattr(e, "read", None)
        return corpo_erro().decode("utf-8", "replace") if corpo_erro else ""


ONVIF_PORTAS = (5000, 80, 8899, 8080, 2020, 8000, 6688)


def onvif_caminhos(c: dict, log: list | None = None) -> list[str]:
    """Pergunta à câmera (ONVIF) os endereços RTSP. Devolve caminhos (ex.: /onvif1). Vazio se não deu."""
    usuario, senha = c.get("usuario", ""), c.get("senha", "")
    for porta in ONVIF_PORTAS:
        if not _porta_aberta(c["ip"], porta, 0.8):
            continue
        base = f"http://{c['ip']}:{porta}/onvif/device_service"
        cap = _onvif_post(base, '<GetCapabilities xmlns="http://www.onvif.org/ver10/device/wsdl"><Category>Media</Category></GetCapabilities>', usuario, senha)
        if log is not None:
            log.append({"caminho": f"ONVIF :{porta}", "etapa": "capacidades", "codigo": 200 if "XAddr" in cap else 0,
                        "resposta": "NotAuthorized" if "NotAuthorized" in cap else ("ok" if "XAddr" in cap else (cap[:60] or "sem resposta")), "servidor": ""})
        if "NotAuthorized" in cap:
            return ["__senha__"]
        m = re.search(r"<[^>]*Media>.*?<[^>]*XAddr>([^<]+)<", cap, re.S)
        if not m:
            continue
        media = m.group(1).strip()
        media = re.sub(r"^http://[^/]+", f"http://{c['ip']}:{porta}", media)   # alguns devolvem IP errado
        perf = _onvif_post(media, '<GetProfiles xmlns="http://www.onvif.org/ver10/media/wsdl"/>', usuario, senha)
        tokens = re.findall(r'<[^>]*Profiles[^>]*token="([^"]+)"', perf)
        caminhos = []
        for tk in tokens[:4]:
            uri = _onvif_post(media, f'<GetStreamUri xmlns="http://www.onvif.org/ver10/media/wsdl"><StreamSetup>'
                                     f'<Stream xmlns="http://www.onvif.org/ver10/schema">RTP-Unicast</Stream>'
                                     f'<Transport xmlns="http://www.onvif.org/ver10/schema"><Protocol>RTSP</Protocol></Transport>'
                                     f'</StreamSetup><ProfileToken>{tk}</ProfileToken></GetStreamUri>', usuario, senha)
            mu = re.search(r"<[^>]*Uri>\s*rtsp://[^/]+(/[^<]*)<", uri)
            if mu:
                caminhos.append(mu.group(1).replace("&amp;", "&").strip())
        if log is not None:
            log.append({"caminho": f"ONVIF :{porta}", "etapa": "endereços", "codigo": 200 if caminhos else 0,
                        "resposta": ", ".join(cm.split("?")[0] for cm in caminhos) or "nenhum", "servidor": ""})
        if caminhos:
            return caminhos
    return []


def _abre_imagem(url: str, timeout_s: float, transporte: str = "tcp", log: list | None = None, rotulo: str = "") -> str | None:
    """Resolução se conseguiu 1 quadro, None se não."""
    res: dict = {"etapa": "não terminou a tempo"}

    def tentar():
        cap = abrir(url, int(timeout_s * 1000) - 2000, transporte)
        try:
            if not cap.isOpened():
                res["etapa"] = getattr(cap, "erro", None) or "não abriu o vídeo"
                return
            res["etapa"] = "abriu, mas não chegou imagem"
            for _ in range(20):
                lido, img = cap.read()
                if lido and img is not None:
                    h, w = img.shape[:2]
                    res["r"] = f"{w}x{h}"
                    return
            res["etapa"] = getattr(cap, "erro", None) or res["etapa"]
        finally:
            res["passos"] = list(getattr(cap, "passos", []) or [])
            cap.release()

    t = threading.Thread(target=tentar, daemon=True)
    t.start()
    t.join(timeout_s)
    if log is not None:
        log.append({"caminho": rotulo, "etapa": f"imagem ({'LEITOR PRÓPRIO' if transporte == 'proprio' else transporte.upper()})", "codigo": 200 if res.get("r") else 0,
                    "resposta": res.get("r") or res["etapa"], "servidor": ""})
        for passo in res.get("passos", [])[:30]:
            log.append({"caminho": "", "etapa": "  leitor próprio", "codigo": 0, "resposta": passo, "servidor": ""})
    return res.get("r")


def _abre_qualquer(c: dict, timeout_s: float, log: list | None) -> tuple[str | None, str]:
    """Tenta o jeito salvo e depois os outros (TCP, UDP e o leitor próprio).
    Devolve (resolução, jeito que funcionou)."""
    primeiro = c.get("transporte") or "tcp"
    ordem = [primeiro] + [t for t in ("tcp", "udp", "proprio") if t != primeiro]
    if not _tem_av():
        ordem = [t for t in ordem if t != "proprio"]
    for tr in ordem:
        r = _abre_imagem(montar_url(c), timeout_s, tr, log, caminho_video(c, esconder_senha=True))
        if r:
            return r, tr
    return None, primeiro


def testar(c: dict, timeout_s: float = 12) -> dict:
    """Tenta pegar 1 quadro. Se falhar, descobre o motivo (senha ou caminho) e procura o caminho certo."""
    if not _porta_aberta(c["ip"], c["porta"]):
        return {"ok": False, "erro": f"Nada respondeu em {c['ip']}:{c['porta']}. Confira se a câmera está ligada, "
                                     "no mesmo Wi-Fi/roteador do notebook, o IP e a porta (quase sempre 554)."}
    log: list = []
    r, tr = _abre_qualquer(c, timeout_s, log)
    if r:
        return {"ok": True, "resolucao": r, **({"sugestao": {"transporte": tr}} if tr != (c.get("transporte") or "tcp") else {})}

    cod = rtsp_describe(c, log=log)
    if cod == 401:
        return {"ok": False, "motivo": "senha", "detalhes": log,
                "erro": "A câmera recusou o usuário ou a senha. O caminho está certo — confira só usuário e senha."}
    if cod == 200:
        return {"ok": False, "motivo": "formato", "detalhes": log,
                "erro": "Usuário, senha e caminho estão certos, mas a imagem não abriu. Tente a qualidade Leve "
                        "(ou, no app/NVR, mude o vídeo da câmera de H.265 para H.264)."}

    if cod == 400:
        # A câmera responde 400 quando a senha vai junto. Prova: manda uma senha errada de propósito.
        # Se a resposta for igual, a câmera usa o 400 para "senha errada" (algumas Yoosee fazem isso).
        cod_errada = rtsp_describe({**c, "senha": "senha-errada-de-teste-123"}, log=log)
        if log:
            log[-1]["etapa"] += " — senha errada de propósito"
        if cod_errada == 400:
            # Visto em câmeras Yoosee/GW (firmware HiIpCamera): respondem 400 a QUALQUER pedido de vídeo
            # que leve senha, certa ou errada. Não dá pra saber se a senha está certa por aqui.
            return {"ok": False, "motivo": "firmware", "detalhes": log,
                    "erro": "Esta câmera recusa (400) todo pedido de vídeo que leva senha (defeito conhecido de algumas "
                            "Yoosee) e nem o leitor próprio conseguiu abrir. Abra “Detalhes técnicos” e me mande um print."}

    def achou(caminho: str, origem: str) -> dict:
        mostra = caminho.split("&password")[0]
        r, tr = _abre_qualquer({**c, "marca": "outro", "caminho": caminho}, timeout_s, log)
        sug = {"marca": "outro", "caminho": caminho, "transporte": tr}
        if r:
            return {"ok": True, "resolucao": r, "sugestao": sug,
                    "aviso": f"Achei o caminho certo ({mostra}, {origem}) e já ajustei. É só salvar."}
        return {"ok": False, "motivo": "formato", "sugestao": sug, "detalhes": log,
                "erro": f"Achei o caminho ({mostra}, {origem}) e a senha está certa, mas a imagem não abriu (testei TCP, UDP e o leitor próprio). "
                        "Abra “Detalhes técnicos” e me mande um print."}

    # 1) pergunta pra própria câmera (ONVIF)
    onvif = onvif_caminhos(c, log)
    if onvif == ["__senha__"]:
        return {"ok": False, "motivo": "senha", "detalhes": log,
                "erro": "A câmera recusou o usuário ou a senha (confirmado pelo ONVIF). Confira a senha do administrador no app."}
    for caminho in onvif:
        res = achou(caminho, "informado pela câmera")
        if res["ok"]:
            return res
    if onvif:
        return achou(onvif[0], "informado pela câmera")

    # 2) caminhos mais comuns com o mesmo usuário e senha
    recusou_senha = False
    for caminho in CAMINHOS_COMUNS:
        cod = rtsp_describe(c, caminho, log)
        if cod == 401:
            recusou_senha = True
        if cod == 200:
            return achou(caminho, "caminho comum")
    if recusou_senha:
        return {"ok": False, "motivo": "senha", "detalhes": log,
                "erro": "A câmera existe, mas recusou o usuário ou a senha. Confira usuário e senha."}
    return {"ok": False, "motivo": "caminho", "detalhes": log,
            "erro": "A câmera respondeu, mas não entregou vídeo em nenhum caminho conhecido. "
                    "Abra “Detalhes técnicos” abaixo e me mande um print."}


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
                "transporte": c.get("transporte", "tcp"), "recorte": c.get("recorte", "inteira"), "endereco": montar_url(c, esconder_senha=True), "rede": True}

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
