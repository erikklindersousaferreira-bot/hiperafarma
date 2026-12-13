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
