// Kit visual da Plataforma HiperaFarma: cores oficiais, ícones de traço e componentes base.
import { useEffect, useState } from "react";

export const T = {
  azul: "#1A3A8F",
  azulEscuro: "#132C6E",
  azulClaro: "#2450B5",
  azulFundo: "#EEF2FB",
  amarelo: "#F5A800",
  vermelho: "#C62828",
  vermelhoFundo: "#FDECEC",
  verde: "#15803D",
  verdeFundo: "#E8F5EC",
  laranja: "#B45309",
  laranjaFundo: "#FEF3E2",
  branco: "#FFFFFF",
  fundo: "#F4F6FA",
  linha: "#E2E7F0",
  linhaForte: "#CDD5E3",
  texto: "#0F172A",
  textoSec: "#556179",
  textoTer: "#8A96AD",
};

export const useLargura = () => {
  const [w, setW] = useState(typeof window === "undefined" ? 1280 : window.innerWidth);
  useEffect(() => {
    const f = () => setW(window.innerWidth);
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return w;
};
export const useCelular = () => useLargura() < 768;

// ---- formatação ----------------------------------------------------------------------
const fmtMoeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const moeda = (v) => fmtMoeda.format(Number(v) || 0);
export const numero = (v, casas = 0) => (v == null ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: casas || 2 }));
export const dataBR = (d) => {
  if (!d) return "—";
  const [a, m, dia] = String(d).slice(0, 10).split("-");
  return `${dia}/${m}/${a}`;
};
export const dataHora = (d) => (d ? new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
export const hojeISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const mesNome = (ym) => {
  const [a, m] = ym.split("-");
  return `${["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][Number(m) - 1]}/${a.slice(2)}`;
};

// ---- ícones de traço ----------------------------------------------------------------------
const P = {
  visao: <><rect x="3" y="3" width="7" height="9" rx="1" /><rect x="14" y="3" width="7" height="5" rx="1" /><rect x="14" y="12" width="7" height="9" rx="1" /><rect x="3" y="16" width="7" height="5" rx="1" /></>,
  pedidos: <><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><polyline points="14,2 14,8 20,8" /></>,
  deposito: <><path d="M21 8l-9-5-9 5v8l9 5 9-5V8z" /><path d="M3.27 8L12 13l8.73-5" /><line x1="12" y1="22" x2="12" y2="13" /></>,
  manutencao: <><path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z" /></>,
  estoque: <><path d="M3 3h18v4H3z" /><path d="M5 7v14h14V7" /><line x1="10" y1="12" x2="14" y2="12" /></>,
  produtos: <><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z" /><path d="M3.27 6.96L12 12.01l8.73-5.05" /><path d="M12 22.08V12" /></>,
  laboratorio: <><line x1="9" y1="3" x2="15" y2="3" /><polyline points="9,3 5,20 19,20 15,3" /><line x1="7" y1="13" x2="17" y2="13" /></>,
  relatorios: <><line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" /></>,
  previsao: <polyline points="22,12 18,12 15,21 9,3 6,12 2,12" />,
  painel: <><path d="M3 3v18h18" /><polyline points="7,14 11,10 14,13 20,7" /></>,
  materiais: <><path d="M20 7H4a1 1 0 00-1 1v12a1 1 0 001 1h16a1 1 0 001-1V8a1 1 0 00-1-1z" /><path d="M16 7V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v2" /><line x1="3" y1="13" x2="21" y2="13" /></>,
  entrada: <><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7,10 12,15 17,10" /><line x1="12" y1="15" x2="12" y2="3" /></>,
  envio: <><rect x="1" y="3" width="15" height="13" /><polygon points="16,8 20,8 23,11 23,16 16,16 16,8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>,
  farmacia: <><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" /><polyline points="9,22 9,12 15,12 15,22" /></>,
  usuarios: <><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 00-3-3.87" /><path d="M16 3.13a4 4 0 010 7.75" /></>,
  config: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" /></>,
  sair: <><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" /><polyline points="16,17 21,12 16,7" /><line x1="21" y1="12" x2="9" y2="12" /></>,
  mais: <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>,
  menos: <line x1="5" y1="12" x2="19" y2="12" />,
  fechar: <><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>,
  lapis: <><path d="M12 20h9" /><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z" /></>,
  desfazer: <><polyline points="1,4 1,10 7,10" /><path d="M3.51 15a9 9 0 102.13-9.36L1 10" /></>,
  lupa: <><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></>,
  alerta: <><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></>,
  cadeado: <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0110 0v4" /></>,
  recolher: <><polyline points="11,17 6,12 11,7" /><polyline points="18,17 13,12 18,7" /></>,
  expandir: <><polyline points="13,17 18,12 13,7" /><polyline points="6,17 11,12 6,7" /></>,
  menu: <><line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" /></>,
  historico: <><circle cx="12" cy="12" r="10" /><polyline points="12,6 12,12 16,14" /></>,
  seta: <polyline points="9,18 15,12 9,6" />,
  compra: <><circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 1h4l2.68 13.39a2 2 0 002 1.61h9.72a2 2 0 002-1.61L23 6H6" /></>,
};

export function Icone({ nome, tamanho = 18, cor = "currentColor", espessura = 1.8 }) {
  return (
    <svg width={tamanho} height={tamanho} viewBox="0 0 24 24" fill="none" stroke={cor} strokeWidth={espessura}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: "none" }}>
      {P[nome]}
    </svg>
  );
}

// ---- componentes ----------------------------------------------------------------------------
export function Botao({ children, onClick, tipo = "secundario", pequeno, desativado, icone, type = "button", titulo, cheio, estilo }) {
  const base = {
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6,
    height: pequeno ? 30 : 36, padding: pequeno ? "0 10px" : "0 14px", borderRadius: 8,
    fontSize: pequeno ? 12.5 : 13.5, fontWeight: 600, fontFamily: "inherit", whiteSpace: "nowrap",
    cursor: desativado ? "default" : "pointer", opacity: desativado ? 0.5 : 1, width: cheio ? "100%" : undefined,
  };
  const cores = {
    primario: { background: T.azul, color: T.branco, border: `1px solid ${T.azul}` },
    secundario: { background: T.branco, color: T.texto, border: `1px solid ${T.linhaForte}` },
    perigo: { background: T.branco, color: T.vermelho, border: `1px solid ${T.linhaForte}` },
    fantasma: { background: "transparent", color: T.textoSec, border: "1px solid transparent" },
  };
  return (
    <button type={type} title={titulo} aria-label={titulo} onClick={desativado ? undefined : onClick} disabled={desativado}
      style={{ ...base, ...cores[tipo], ...estilo }}>
      {icone ? <Icone nome={icone} tamanho={pequeno ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

export const campoEstilo = {
  width: "100%", height: 36, padding: "0 10px", border: `1px solid ${T.linhaForte}`, borderRadius: 8,
  fontSize: 13.5, fontFamily: "inherit", color: T.texto, background: T.branco, boxSizing: "border-box", outline: "none",
};

export function Campo({ rotulo, children, ajuda, largura }) {
  return (
    <label style={{ display: "grid", gap: 4, minWidth: 0, gridColumn: largura }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: T.textoSec }}>{rotulo}</span>
      {children}
      {ajuda ? <span style={{ fontSize: 11.5, color: T.textoTer }}>{ajuda}</span> : null}
    </label>
  );
}

export function Cartao({ titulo, acao, children, sem_padding, estilo }) {
  return (
    <section style={{ background: T.branco, border: `1px solid ${T.linha}`, borderRadius: 10, minWidth: 0, ...estilo }}>
      {titulo ? (
        <header style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px", borderBottom: `1px solid ${T.linha}` }}>
          <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 700, color: T.texto }}>{titulo}</h3>
          {acao ? <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>{acao}</div> : null}
        </header>
      ) : null}
      <div style={{ padding: sem_padding ? 0 : 16 }}>{children}</div>
    </section>
  );
}

export function Indicador({ rotulo, valor, detalhe, tom }) {
  const cor = { alerta: T.laranja, ruim: T.vermelho, bom: T.verde }[tom] || T.texto;
  return (
    <div style={{ background: T.branco, border: `1px solid ${T.linha}`, borderRadius: 10, padding: "14px 16px", minWidth: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: T.textoSec }}>{rotulo}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: cor, marginTop: 4, letterSpacing: "-0.01em", fontVariantNumeric: "tabular-nums" }}>{valor}</div>
      {detalhe ? <div style={{ fontSize: 12, color: T.textoTer, marginTop: 2 }}>{detalhe}</div> : null}
    </div>
  );
}

export function Etiqueta({ children, tom = "neutro" }) {
  const c = {
    neutro: [T.textoSec, T.fundo], azul: [T.azul, T.azulFundo], verde: [T.verde, T.verdeFundo],
    laranja: [T.laranja, T.laranjaFundo], vermelho: [T.vermelho, T.vermelhoFundo],
  }[tom];
  return <span style={{ display: "inline-block", fontSize: 11.5, fontWeight: 600, color: c[0], background: c[1], borderRadius: 5, padding: "2px 7px", whiteSpace: "nowrap" }}>{children}</span>;
}

export function Tabela({ colunas, linhas, vazio = "Nada por aqui ainda.", aoClicar, chave = (l, i) => l.id ?? i }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr>
            {colunas.map((c) => (
              <th key={c.titulo} style={{ textAlign: c.direita ? "right" : "left", padding: "9px 14px", fontSize: 11.5, fontWeight: 600, color: T.textoSec, background: T.fundo, borderBottom: `1px solid ${T.linha}`, whiteSpace: "nowrap" }}>{c.titulo}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.length === 0 ? (
            <tr><td colSpan={colunas.length} style={{ padding: "22px 14px", textAlign: "center", color: T.textoTer }}>{vazio}</td></tr>
          ) : linhas.map((l, i) => (
            <tr key={chave(l, i)} onClick={aoClicar ? () => aoClicar(l) : undefined} style={{ cursor: aoClicar ? "pointer" : "default", borderBottom: `1px solid ${T.linha}` }}
              onMouseEnter={(e) => { if (aoClicar) e.currentTarget.style.background = T.fundo; }} onMouseLeave={(e) => { e.currentTarget.style.background = ""; }}>
              {colunas.map((c) => (
                <td key={c.titulo} style={{ padding: "9px 14px", textAlign: c.direita ? "right" : "left", whiteSpace: c.quebra ? "normal" : "nowrap", color: T.texto, fontVariantNumeric: c.direita ? "tabular-nums" : undefined, ...c.estilo }}>
                  {c.valor(l)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Janela({ titulo, aoFechar, children, rodape, largura = 640 }) {
  const celular = useCelular();
  useEffect(() => {
    const f = (e) => { if (e.key === "Escape") aoFechar(); };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [aoFechar]);
  return (
    <div role="dialog" aria-modal="true" aria-label={titulo} onMouseDown={(e) => { if (e.target === e.currentTarget) aoFechar(); }}
      style={{ position: "fixed", inset: 0, zIndex: 1500, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: celular ? "flex-end" : "center", justifyContent: "center", padding: celular ? 0 : 16 }}>
      <div style={{ background: T.branco, width: "100%", maxWidth: celular ? "100%" : largura, maxHeight: celular ? "94vh" : "90vh", borderRadius: celular ? "14px 14px 0 0" : 12, display: "flex", flexDirection: "column", boxShadow: "0 20px 50px rgba(15,23,42,0.25)" }}>
        <header style={{ display: "flex", alignItems: "center", padding: "14px 18px", borderBottom: `1px solid ${T.linha}` }}>
          <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: T.texto }}>{titulo}</h2>
          <button type="button" onClick={aoFechar} aria-label="Fechar" style={{ marginLeft: "auto", border: "none", background: "transparent", cursor: "pointer", color: T.textoSec, padding: 6, display: "flex" }}><Icone nome="fechar" /></button>
        </header>
        <div style={{ padding: 18, overflowY: "auto", flex: 1 }}>{children}</div>
        {rodape ? <footer style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "12px 18px", borderTop: `1px solid ${T.linha}`, flexWrap: "wrap" }}>{rodape}</footer> : null}
      </div>
    </div>
  );
}

export function Aviso({ tom = "erro", children }) {
  const c = tom === "erro" ? [T.vermelho, T.vermelhoFundo] : tom === "ok" ? [T.verde, T.verdeFundo] : [T.laranja, T.laranjaFundo];
  if (!children) return null;
  return <div role={tom === "erro" ? "alert" : "status"} style={{ background: c[1], color: c[0], fontSize: 13, padding: "9px 12px", borderRadius: 8, lineHeight: 1.45 }}>{children}</div>;
}

export function Titulo({ titulo, subtitulo, acoes }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap", marginBottom: 18 }}>
      <div style={{ minWidth: 0 }}>
        <h1 style={{ margin: 0, fontSize: 21, fontWeight: 700, color: T.texto, letterSpacing: "-0.01em" }}>{titulo}</h1>
        {subtitulo ? <p style={{ margin: "4px 0 0", fontSize: 13.5, color: T.textoSec }}>{subtitulo}</p> : null}
      </div>
      {acoes ? <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>{acoes}</div> : null}
    </div>
  );
}

export const Carregando = ({ texto = "Carregando…" }) => <p style={{ color: T.textoSec, fontSize: 13.5 }}>{texto}</p>;

export function Grade({ colunas = 4, min = 200, gap = 12, children }) {
  return <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap, maxWidth: "100%" }} data-colunas={colunas}>{children}</div>;
}
