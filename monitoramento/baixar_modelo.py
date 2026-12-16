"""
Baixa os modelos YOLOX (licença Apache-2.0, uso comercial liberado) do repositório oficial
da Megvii e confere o SHA-256 de cada arquivo.

    .venv\\Scripts\\python baixar_modelo.py            -> nano, tiny e s (o s é usado só no "olhar de perto" da sacola)
    .venv\\Scripts\\python baixar_modelo.py yolox_s    -> modelo maior (mais preciso, mais lento)
"""
import hashlib
import sys
import urllib.request

from motor.config import MODELOS

BASE = "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/"
MODELOS_CONHECIDOS = {
    "yolox_nano": "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d",
    "yolox_tiny": "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7",
    "yolox_s": "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063",
}


def sha256(caminho):
    h = hashlib.sha256()
    with open(caminho, "rb") as f:
        for bloco in iter(lambda: f.read(1 << 20), b""):
            h.update(bloco)
    return h.hexdigest()


def baixar(nome: str) -> bool:
    MODELOS.mkdir(parents=True, exist_ok=True)
    destino = MODELOS / f"{nome}.onnx"
    esperado = MODELOS_CONHECIDOS[nome]
    if destino.exists() and sha256(destino) == esperado:
        print(f"{nome}: já está baixado.")
        return True
    print(f"{nome}: baixando…")
    tmp = destino.with_suffix(".parcial")
    urllib.request.urlretrieve(BASE + f"{nome}.onnx", tmp)
    if sha256(tmp) != esperado:
        tmp.unlink(missing_ok=True)
        print(f"{nome}: arquivo baixado não confere (SHA-256). Nada foi instalado.")
        return False
    tmp.replace(destino)
    print(f"{nome}: ok.")
    return True


if __name__ == "__main__":
    nomes = sys.argv[1:] or ["yolox_nano", "yolox_tiny", "yolox_s"]   # o "s" é o olhar de perto (sacola)
    ok = all(baixar(n) for n in nomes if n in MODELOS_CONHECIDOS)
    raise SystemExit(0 if ok else 1)
