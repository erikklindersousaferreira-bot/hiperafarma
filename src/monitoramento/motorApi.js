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

// imagem (foto da câmera para o editor de zonas) — fica só na memória do navegador
export async function chamarImagem(caminho) {
  const token = tokenAtual();
  let res;
  try {
    res = await fetch(`${MOTOR_URL}${caminho}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store" });
  } catch {
    throw new MotorDesligado("Motor de IA desligado ou inacessível.");
  }
  if (res.status === 401) { guardarToken(null); throw new Bloqueado("Módulo bloqueado."); }
  if (!res.ok) {
    let d = null;
    try { d = await res.json(); } catch { /* */ }
    throw new Error(d?.detail || `Erro ${res.status}`);
  }
  return res.blob();
}

const q = (o) => {
  const p = Object.entries(o).filter(([, v]) => v != null && v !== "");
  return p.length ? `?${p.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}` : "";
};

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
  gravarTeste: (segundos) => chamar("/api/diagnostico/gravar", { metodo: "POST", corpo: { segundos } }),
  procurarCameras: () => chamar("/api/cameras/procurar"),
  testarCameraRede: (c) => chamar("/api/cameras/rede/testar", { metodo: "POST", corpo: c }),
  salvarCameraRede: (c, id) => (id
    ? chamar(`/api/cameras/rede/${id}`, { metodo: "PUT", corpo: c })
    : chamar("/api/cameras/rede", { metodo: "POST", corpo: c })),
  removerCameraRede: (id) => chamar(`/api/cameras/rede/${id}`, { metodo: "DELETE" }),
  zonas: (camera) => chamar(`/api/zonas${q({ camera })}`),
  salvarZonas: (camera, zonas) => chamar(`/api/zonas${q({ camera })}`, { metodo: "PUT", corpo: { zonas } }),
  quadro: () => chamarImagem("/api/quadro"),
  atendentes: () => chamar("/api/config/atendentes"),
  salvarAtendentes: (c) => chamar("/api/config/atendentes", { metodo: "PUT", corpo: c }),
  marcarPessoa: (cliente, tipo) => chamar(`/api/pessoas/${cliente}/tipo`, { metodo: "POST", corpo: { tipo } }),
  visaoGeral: (dia) => chamar(`/api/visao-geral${q({ dia })}`),
  visitas: (dia, status) => chamar(`/api/visitas${q({ dia, status })}`),
  visita: (id) => chamar(`/api/visitas/${id}`),
};

export const wsUrl = () => MOTOR_URL.replace(/^http/, "ws") + "/ws/ao-vivo";
