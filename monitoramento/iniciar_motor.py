"""Sobe o motor de IA em http://127.0.0.1:8765 (só neste computador)."""
import uvicorn

from motor.config import carregar

if __name__ == "__main__":
    cfg = carregar()
    print(f"Monitoramento Inteligente — motor em http://{cfg['host']}:{cfg['porta']}  (Ctrl+C para desligar)")
    uvicorn.run("motor.app:app", host=cfg["host"], port=int(cfg["porta"]), log_level="warning")
