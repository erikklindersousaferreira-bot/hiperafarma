"""
Ferramenta de desenvolvimento: roda o detector + rastreador num vídeo gravado (ex.: um teste
seu andando na frente da webcam) e mostra o resumo. Não aparece no painel.

    .venv\\Scripts\\python -m testes.testar_video caminho\\do\\video.mp4 [--saida anotado.mp4] [--modelo yolox_tiny]

Use para comparar mudanças no rastreador sempre com o MESMO vídeo.
"""
import argparse
import time
from pathlib import Path

import cv2

from motor.aparencia import extrair
from motor.config import MODELOS
from motor.detector import Detector
from motor.rastreador import Entrada, Rastreador


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--saida")
    ap.add_argument("--modelo", default="yolox_tiny")
    ap.add_argument("--conf", type=float, default=0.25)
    a = ap.parse_args()

    det = Detector(MODELOS / f"{a.modelo}.onnx")
    rast = Rastreador()
    cap = cv2.VideoCapture(a.video)
    fps = cap.get(cv2.CAP_PROP_FPS) or 15
    rast.p.fps_ref = fps
    escritor = None
    n = 0
    t_ini = time.time()
    while True:
        ok, img = cap.read()
        if not ok:
            break
        t = n / fps
        dets = det.detectar(img, conf_min=a.conf)
        ativos = rast.atualizar([Entrada(d.caixa, d.confianca, extrair(img, d.caixa)) for d in dets], t)
        if a.saida:
            for tr in ativos:
                x1, y1, x2, y2 = tr.caixa().astype(int)
                cv2.rectangle(img, (x1, y1), (x2, y2), (0, 200, 255), 2)
                cv2.putText(img, f"#{tr.cliente:03d}", (x1, max(12, y1 - 4)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 200, 255), 2)
            if escritor is None:
                escritor = cv2.VideoWriter(a.saida, cv2.VideoWriter_fourcc(*"mp4v"), fps, (img.shape[1], img.shape[0]))
            escritor.write(img)
        n += 1
    dur = time.time() - t_ini
    if escritor:
        escritor.release()
    tipos = {}
    for e in rast.eventos:
        tipos[e.tipo] = tipos.get(e.tipo, 0) + 1
    print(f"quadros: {n}  |  velocidade: {n / max(dur, 1e-6):.1f} quadros/s com {a.modelo}")
    print(f"pessoas confirmadas (números dados): {rast.estat['confirmadas']}")
    print(f"recuperadas por aparência: {rast.estat['recuperadas']}  |  inconclusivas: {rast.estat['inconclusivas']}  |  perdidas: {rast.estat['perdidas']}  |  ruído descartado: {rast.estat['descartadas']}")
    print("eventos:", tipos)


if __name__ == "__main__":
    main()
