// Conversa com o motor de IA que roda no próprio notebook (127.0.0.1).
// O vídeo nunca passa pela internet: o navegador busca direto no computador local.

export const MOTOR_URL = (import.meta.env.VITE_MOTOR_URL || "http://127.0.0.1:8765").replace(/\/$/, "");
const CHAVE = "mi_token";

export const tokenAtual = () => {
  try { return sessionStorage.getItem(CHAVE); } catch { return null; }
};
export const guardarToken = (t) => {
  try { t ? sessionStorage.setItem(CHAVE, t) : sessionStorage.removeItem(CHAVE); } catch { /* aba privada */ }
};

export class Bloqueado extends Error {}
export class MotorDesligado extends Error {}

export async function chamar(caminho, { metodo = "GET", corpo } = {}) {
  const token = tokenAtual();
  let res;
  try {
    res = await fetch(`${MOTOR_URL}${caminho}`, {
      method: metodo,
      headers: {
        ...(corpo ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  } catch {
    throw new MotorDesligado("Motor de IA desligado ou inacessível.");
  }
  let dados = null;
  try { dados = await res.json(); } catch { /* sem corpo */ }
  if (res.status === 401) {
    if (caminho !== "/api/auth/desbloquear") guardarToken(null);
    throw new Bloqueado(dados?.detail || "Módulo bloqueado.");
  }
  if (!res.ok) throw new Error(dados?.detail || `Erro ${res.status}`);
  return dados;
}

export const api = {
  saude: () => chamar("/api/saude"),
  desbloquear: (senha) => chamar("/api/auth/desbloquear", { metodo: "POST", corpo: { senha } }),
  atividade: () => chamar("/api/auth/atividade", { metodo: "POST" }),
  bloquear: () => chamar("/api/auth/bloquear", { metodo: "POST" }),
  cameras: () => chamar("/api/cameras"),
  iniciar: (camera) => chamar("/api/monitoramento/iniciar", { metodo: "POST", corpo: { camera } }),
  pausar: () => chamar("/api/monitoramento/pausar", { metodo: "POST" }),
  retomar: () => chamar("/api/monitoramento/retomar", { metodo: "POST" }),
  encerrar: () => chamar("/api/monitoramento/encerrar", { metodo: "POST" }),
  status: () => chamar("/api/status"),
  eventos: () => chamar("/api/eventos"),
  diagnostico: () => chamar("/api/diagnostico"),
};

export const wsUrl = () => MOTOR_URL.replace(/^http/, "ws") + "/ws/ao-vivo";
