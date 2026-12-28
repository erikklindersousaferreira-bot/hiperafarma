// Comunicação da Plataforma com o banco.
// Tudo passa por funções do banco (RPC) que conferem o token da sessão e a permissão do usuário
// no servidor. As tabelas novas (plat_*, mat_*) não aceitam leitura nem escrita direta.

const SUPABASE_URL = "https://iqcqcpjbxjwzmwrpoiya.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlxY3FjcGpieGp3em13cnBvaXlhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAzNjI1MTUsImV4cCI6MjA5NTkzODUxNX0.g0vSYtwKjoQQ4a4XKTB4rd658I46HHov2vsAcW60vKg";
const CHAVE = "hiperafarma_plataforma";

export class SessaoExpirada extends Error {}

export const sessaoAtual = () => {
  try {
    const s = JSON.parse(localStorage.getItem(CHAVE) || "null");
    if (!s?.token || new Date(s.expira_em) <= new Date()) return null;
    return s;
  } catch { return null; }
};

const guardar = (s) => {
  try { s ? localStorage.setItem(CHAVE, JSON.stringify(s)) : localStorage.removeItem(CHAVE); } catch { /* aba privada */ }
};

const traduzir = (texto) => {
  try {
    const e = JSON.parse(texto);
    return { codigo: e.message, msg: e.hint || e.message || "Erro inesperado." };
  } catch { return { codigo: "", msg: texto || "Erro inesperado." }; }
};

export async function rpc(nome, args = {}, { comToken = true } = {}) {
  const corpo = { ...args };
  if (comToken) {
    const s = sessaoAtual();
    if (!s) throw new SessaoExpirada("Entre de novo para continuar.");
    corpo.p_token = s.token;
  }
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nome}`, {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
    });
  } catch {
    throw new Error("Sem conexão com o servidor. Confira a internet.");
  }
  const texto = await res.text();
  if (!res.ok) {
    const { codigo, msg } = traduzir(texto);
    if (codigo === "sessao_invalida") { guardar(null); throw new SessaoExpirada(msg); }
    if (res.status === 404 || /Could not find the function/i.test(texto)) {
      throw new Error("A Plataforma ainda não foi instalada no banco (falta rodar o SQL 0009).");
    }
    const err = new Error(msg);
    err.codigo = codigo;
    throw err;
  }
  return texto ? JSON.parse(texto) : null;
}

// Chamado no login normal do sistema (mesmo usuário e senha). Nunca impede o login antigo.
export async function platEntrar(usuario, senha) {
  try {
    const r = await rpc("plat_login", { p_usuario: usuario, p_senha: senha }, { comToken: false });
    if (!r || r.erro) { guardar(null); return { erro: r?.erro || "Não foi possível entrar." }; }
    guardar(r);
    return r;
  } catch (e) {
    return { erro: e.message };
  }
}

export async function platSair() {
  const s = sessaoAtual();
  guardar(null);
  if (s) { try { await rpc("plat_logout", { p_token: s.token }, { comToken: false }); } catch { /* já saiu */ } }
}

export const temPermissao = (modulo, nivel = "ver") => {
  const peso = { ver: 1, editar: 2, admin: 3 };
  const n = sessaoAtual()?.permissoes?.[modulo];
  return !!n && peso[n] >= peso[nivel];
};

// Atualiza as permissões guardadas (depois que o administrador muda algo)
export async function recarregarPermissoes() {
  const s = sessaoAtual();
  if (!s) return null;
  const r = await rpc("plat_minhas_permissoes");
  guardar({ ...s, permissoes: r.permissoes });
  return r.permissoes;
}
