// Mesma paleta do sistema de solicitação (objeto C do App.jsx), com tons de monitoramento.
export const K = {
  azul: "#1A3A8F",
  azulClaro: "#2450B5",
  amarelo: "#F5A800",
  vermelho: "#D72B2B",
  verde: "#16A34A",
  branco: "#FFFFFF",
  fundo: "#F4F6FA",
  linha: "#E2E7F0",
  linhaForte: "#D1D9E6",
  texto: "#0F172A",
  textoSec: "#5B6880",
  textoTer: "#8A96AD",
  tela: "#0B1220",        // fundo do vídeo
  telaLinha: "#1E293B",
};

export const fonteMono = "'JetBrains Mono', 'Cascadia Mono', Consolas, monospace";

// Cores faladas pela IA -> amostra de cor
export const CORES_ROUPA = {
  preto: "#111827", branco: "#F8FAFC", cinza: "#9CA3AF", vermelho: "#DC2626", laranja: "#EA580C",
  amarelo: "#EAB308", verde: "#16A34A", azul: "#2563EB", roxo: "#7C3AED", rosa: "#DB2777", marrom: "#92400E",
};

// Cor fixa por cliente (para a caixa e a trilha)
const PALETA = ["#F5A800", "#22D3EE", "#A3E635", "#F472B6", "#FB923C", "#60A5FA", "#C084FC", "#34D399", "#FACC15", "#F87171"];
export const corCliente = (n) => PALETA[(Math.max(1, n || 1) - 1) % PALETA.length];

export const num = (n) => (n == null ? "—" : `#${String(n).padStart(3, "0")}`);

export const botao = (tipo = "secundario", desativado = false) => ({
  display: "inline-flex", alignItems: "center", gap: 6, height: 34, padding: "0 12px",
  borderRadius: 8, fontSize: 13, fontWeight: 600, fontFamily: "inherit", cursor: desativado ? "default" : "pointer",
  opacity: desativado ? 0.45 : 1, whiteSpace: "nowrap",
  ...(tipo === "primario"
    ? { background: K.azul, color: K.branco, border: `1px solid ${K.azul}` }
    : tipo === "perigo"
      ? { background: K.branco, color: K.vermelho, border: `1px solid ${K.linhaForte}` }
      : { background: K.branco, color: K.texto, border: `1px solid ${K.linhaForte}` }),
});

export const rotulo = { fontSize: 11, fontWeight: 600, color: K.textoTer, textTransform: "uppercase", letterSpacing: "0.04em" };

// Zonas marcadas na imagem
export const TIPOS_ZONA = {
  porta: { label: "Porta", dica: "Linha: quem atravessa entra ou sai da loja", cor: "#F5A800" },
  porta_area: { label: "Área da porta", dica: "Beirada da imagem por onde a pessoa aparece ao entrar e some ao sair", cor: "#F97316" },
  caixa: { label: "Caixa", dica: "Área onde o cliente paga", cor: "#16A34A" },
  atendimento: { label: "Atendimento", dica: "Frente do balcão, lado do cliente", cor: "#2563EB" },
  fila: { label: "Fila", dica: "Onde o cliente espera", cor: "#7C3AED" },
  balcao: { label: "Balcão (atendentes)", dica: "Atrás do balcão: quem fica aqui é atendente", cor: "#0891B2" },
  ignorar: { label: "Ignorar", dica: "A IA não olha aqui (TV, cartaz, rua, espelho)", cor: "#64748B" },
};

export const fmtSeg = (s) => {
  if (s == null) return "—";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${m}min`;
  return m ? `${m}min ${Math.floor(s % 60)}s` : `${Math.floor(s)}s`;
};

export const hora = (t) => (t ? new Date(t * 1000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—");

export const hoje = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const cartao = { background: "#FFFFFF", border: "1px solid #E2E7F0", borderRadius: 10 };
