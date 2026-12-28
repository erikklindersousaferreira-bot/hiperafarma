// Estrutura da Plataforma: menu lateral (recolhível), cabeçalho e porta de entrada dos módulos.
import { Component, createContext, useContext, useState } from "react";
import { T, Icone, Botao, Aviso, campoEstilo } from "./ui";
import { platEntrar, sessaoAtual, temPermissao, SessaoExpirada } from "./api";

const LOGO = "https://i.postimg.cc/pVwVTC9j/LOGO-VERTICALL-EM-PNG.png";

// Módulos da administração. Cada um tem seu próprio menu; a tela inicial mostra um card por módulo.
// Só aparecem módulos que o usuário pode usar (a conferência de verdade é no banco).
export function modulosPlataforma({ usuario, aguardandoDeposito = 0 }) {
  const ehAdminLegado = usuario?.usuario === "admin";
  const semSessao = !sessaoAtual();
  const verMateriais = temPermissao("materiais") || (semSessao && ehAdminLegado);
  const adminPlataforma = temPermissao("plataforma", "admin") || (semSessao && ehAdminLegado);
  return [
    {
      id: "pedidos", curto: "Pedidos", titulo: "Solicitação de pedidos", icone: "pedidos", inicio: "dashboard",
      descricao: "Pedidos das farmácias, depósito, manutenções, produtos e relatórios.",
      itens: [
        { id: "dashboard", rotulo: "Painel", icone: "visao" },
        { id: "pedidos", rotulo: "Pedidos", icone: "pedidos" },
        { id: "deposito", rotulo: "Depósito", icone: "deposito", badge: aguardandoDeposito },
        { id: "manutencoes", rotulo: "Manutenções", icone: "manutencao" },
        { id: "estoque-farmacias", rotulo: "Estoque das farmácias", icone: "estoque" },
        { id: "produtos", rotulo: "Produtos", icone: "produtos" },
        { id: "laboratorios", rotulo: "Laboratórios", icone: "laboratorio" },
        { id: "graficos", rotulo: "Relatórios", icone: "relatorios" },
        { id: "previsao", rotulo: "Previsão", icone: "previsao" },
      ],
    },
    verMateriais && {
      id: "materiais", curto: "Materiais", titulo: "Controle de materiais", icone: "materiais", inicio: "mat-painel",
      descricao: "Materiais de consumo interno: pedidos das farmácias, reposição, alertas e custos.",
      itens: [
        { id: "mat-painel", rotulo: "Painel", icone: "painel" },
        { id: "mat-reposicao", rotulo: "Reposição", icone: "envio" },
        { id: "mat-alertas", rotulo: "Alertas", icone: "alerta" },
        { id: "mat-previsao", rotulo: "Previsão", icone: "previsao" },
        { id: "mat-materiais", rotulo: "Materiais", icone: "materiais" },
        { id: "mat-entradas", rotulo: "Entradas", icone: "entrada" },
        { id: "mat-distribuicao", rotulo: "Distribuição", icone: "deposito" },
        { id: "mat-farmacias", rotulo: "Por farmácia", icone: "farmacia" },
      ],
    },
    {
      id: "farmacias", curto: "Farmácias", titulo: "Gerenciamento de farmácias", icone: "farmacia", inicio: "farmacias",
      descricao: "Cadastro das unidades, logins e senhas de acesso.",
      itens: [{ id: "farmacias", rotulo: "Farmácias", icone: "farmacia" }],
    },
    adminPlataforma && {
      id: "usuarios", curto: "Usuários", titulo: "Usuários e permissões", icone: "usuarios", inicio: "usuarios",
      descricao: "Quem pode acessar cada módulo da Plataforma.",
      itens: [{ id: "usuarios", rotulo: "Usuários e permissões", icone: "usuarios" }],
    },
    adminPlataforma && {
      id: "configuracoes", curto: "Ajustes", titulo: "Configurações", icone: "config", inicio: "configuracoes",
      descricao: "Categorias, fornecedores e registro de alterações (auditoria).",
      itens: [{ id: "configuracoes", rotulo: "Configurações", icone: "config" }],
    },
  ].filter(Boolean);
}

export const moduloDaPagina = (modulos, id) => modulos.find((m) => m.itens.some((i) => i.id === id)) || null;

export const tituloDaPagina = (modulos, id) => {
  if (id === "inicio") return { modulo: null, titulo: "Início" };
  const m = moduloDaPagina(modulos, id);
  const it = m?.itens.find((i) => i.id === id);
  return { modulo: m, titulo: it?.rotulo || "" };
};

const lerRecolhido = () => { try { return localStorage.getItem("plat_menu_recolhido") === "1"; } catch { return false; } };

function ItemMenu({ it, sel, fino, ir }) {
  return (
    <button type="button" onClick={() => ir(it.id)} title={fino ? it.rotulo : undefined} aria-current={sel ? "page" : undefined}
      style={{
        width: "100%", display: "flex", alignItems: "center", gap: 10, height: 36, padding: fino ? 0 : "0 10px",
        justifyContent: fino ? "center" : "flex-start", marginBottom: 2, borderRadius: 8, border: "none", cursor: "pointer",
        background: sel ? T.branco : "transparent", color: sel ? T.azul : "rgba(255,255,255,0.82)",
        fontWeight: sel ? 700 : 500, fontSize: 13.5, fontFamily: "inherit", textAlign: "left", position: "relative",
      }}
      onMouseEnter={(e) => { if (!sel) e.currentTarget.style.background = "rgba(255,255,255,0.08)"; }}
      onMouseLeave={(e) => { if (!sel) e.currentTarget.style.background = "transparent"; }}>
      <Icone nome={it.icone} tamanho={17} cor={sel ? T.azul : "rgba(255,255,255,0.82)"} />
      {!fino ? <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.rotulo}</span> : null}
      {it.badge ? (
        <span style={{ marginLeft: fino ? 0 : "auto", position: fino ? "absolute" : "static", top: 3, right: 6, minWidth: 18, height: 18, borderRadius: 9, background: T.amarelo, color: T.azulEscuro, fontSize: 11, fontWeight: 800, display: "grid", placeItems: "center", padding: "0 5px" }}>{it.badge}</span>
      ) : null}
    </button>
  );
}

export function SidebarPlataforma({ modulos, ativo, setAtivo, usuario, onSair, celular, aberto, aoFechar }) {
  const [recolhido, setRecolhido] = useState(lerRecolhido);
  const fino = recolhido && !celular;
  const alternar = () => {
    const n = !recolhido;
    setRecolhido(n);
    try { localStorage.setItem("plat_menu_recolhido", n ? "1" : "0"); } catch { /* */ }
  };
  if (celular && !aberto) return null;
  const ir = (id) => { setAtivo(id); if (celular && aoFechar) aoFechar(); };
  const atual = moduloDaPagina(modulos, ativo);

  return (
    <>
      {celular ? <div onClick={aoFechar} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.5)", zIndex: 900 }} /> : null}
      <aside style={{
        width: fino ? 68 : 252, background: T.azul, color: T.branco, display: "flex", flexDirection: "column", flexShrink: 0,
        transition: "width 0.18s ease",
        ...(celular ? { position: "fixed", top: 0, left: 0, bottom: 0, zIndex: 1000, overflowY: "auto" } : { position: "sticky", top: 0, height: "100vh" }),
      }}>
        <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, padding: fino ? "18px 0 14px" : "18px 16px 14px" }}>
          {fino ? (
            <div style={{ width: 34, height: 34, borderRadius: 8, background: "rgba(255,255,255,0.12)", display: "grid", placeItems: "center", fontWeight: 800, fontSize: 15 }}>H</div>
          ) : (
            <>
              <img src={LOGO} alt="HiperaFarma" style={{ width: 112, height: "auto" }} />
              <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.6)", fontWeight: 700, letterSpacing: "0.12em" }}>PLATAFORMA</div>
            </>
          )}
          {celular ? (
            <button type="button" onClick={aoFechar} aria-label="Fechar menu" style={{ position: "absolute", top: 14, right: 12, background: "none", border: "none", color: "rgba(255,255,255,0.8)", cursor: "pointer", display: "flex" }}><Icone nome="fechar" /></button>
          ) : null}
        </div>

        <nav style={{ flex: 1, overflowY: "auto", padding: fino ? "4px 10px" : "4px 10px 12px" }}>
          <ItemMenu it={{ id: "inicio", rotulo: "Início", icone: "visao" }} sel={ativo === "inicio"} fino={fino} ir={ir} />
          {atual ? (
            <>
              {!fino ? (
                <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: "rgba(255,255,255,0.45)", padding: "14px 10px 6px" }}>{atual.titulo}</div>
              ) : <div style={{ height: 1, background: "rgba(255,255,255,0.12)", margin: "10px 6px 8px" }} />}
              {atual.itens.map((it) => <ItemMenu key={it.id} it={it} sel={ativo === it.id} fino={fino} ir={ir} />)}
            </>
          ) : (
            <>
              {!fino ? (
                <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: "rgba(255,255,255,0.45)", padding: "14px 10px 6px" }}>Módulos</div>
              ) : <div style={{ height: 1, background: "rgba(255,255,255,0.12)", margin: "10px 6px 8px" }} />}
              {modulos.map((m) => (
                <ItemMenu key={m.id} it={{ id: m.inicio, rotulo: m.titulo, icone: m.icone, badge: m.itens.reduce((t, i) => t + (i.badge || 0), 0) }} sel={false} fino={fino} ir={ir} />
              ))}
            </>
          )}
        </nav>

        <div style={{ borderTop: "1px solid rgba(255,255,255,0.12)", padding: fino ? "10px" : "12px 12px" }}>
          {!fino ? (
            <div style={{ padding: "0 4px 10px" }}>
              <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.5)", fontWeight: 600, letterSpacing: "0.05em" }}>ADMINISTRAÇÃO</div>
              <div style={{ fontSize: 13, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{usuario?.nome}</div>
            </div>
          ) : null}
          <div style={{ display: "flex", gap: 6, flexDirection: fino ? "column" : "row" }}>
            <button type="button" onClick={onSair} title="Sair" style={{ flex: 1, height: 34, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 8, border: "none", background: "rgba(255,255,255,0.1)", color: "rgba(255,255,255,0.85)", cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 600 }}>
              <Icone nome="sair" tamanho={16} />{!fino ? "Sair" : null}
            </button>
            {!celular ? (
              <button type="button" onClick={alternar} title={recolhido ? "Expandir menu" : "Recolher menu"} aria-label={recolhido ? "Expandir menu" : "Recolher menu"} style={{ width: fino ? "100%" : 34, height: 34, display: "grid", placeItems: "center", borderRadius: 8, border: "none", background: "rgba(255,255,255,0.1)", color: "rgba(255,255,255,0.85)", cursor: "pointer" }}>
                <Icone nome={recolhido ? "expandir" : "recolher"} tamanho={16} />
              </button>
            ) : null}
          </div>
        </div>
      </aside>
    </>
  );
}

const migalha = { background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: 13, color: T.textoSec, whiteSpace: "nowrap" };

export function CabecalhoPlataforma({ modulo, titulo, usuario, irPara }) {
  const hojeTxt = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" });
  const hoje = hojeTxt.charAt(0).toUpperCase() + hojeTxt.slice(1);
  return (
    <header style={{ height: 56, display: "flex", alignItems: "center", gap: 10, padding: "0 28px", background: T.branco, borderBottom: `1px solid ${T.linha}`, position: "sticky", top: 0, zIndex: 50 }}>
      <nav aria-label="Você está em" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.textoSec, minWidth: 0 }}>
        {modulo ? (
          <>
            <button type="button" onClick={() => irPara("inicio")} style={migalha}>Início</button>
            <Icone nome="seta" tamanho={14} cor={T.textoTer} />
            {modulo.itens.length > 1 ? (
              <>
                <button type="button" onClick={() => irPara(modulo.inicio)} style={migalha}>{modulo.titulo}</button>
                <Icone nome="seta" tamanho={14} cor={T.textoTer} />
              </>
            ) : null}
          </>
        ) : null}
        <span style={{ color: T.texto, fontWeight: 600, whiteSpace: "nowrap" }}>{titulo}</span>
      </nav>
      <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 14, fontSize: 12.5, color: T.textoSec }}>
        <span>{hoje}</span>
        <span style={{ width: 1, height: 20, background: T.linha }} />
        <span style={{ display: "flex", alignItems: "center", gap: 8, color: T.texto, fontWeight: 600 }}>
          <span style={{ width: 28, height: 28, borderRadius: "50%", background: T.azulFundo, color: T.azul, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 800 }}>
            {(usuario?.nome || "A").slice(0, 1).toUpperCase()}
          </span>
          {usuario?.nome}
        </span>
      </div>
    </header>
  );
}

// ---- porta dos módulos protegidos ---------------------------------------------------------
const SessaoCtx = createContext({ expirou: () => {} });
export const useSessao = () => useContext(SessaoCtx);

// Pede a senha de novo quando a sessão da Plataforma não existe ou expirou (ex.: login feito antes
// da atualização). O login das farmácias e o resto do sistema não dependem disso.
export function ExigeSessao({ usuario, modulo, nivel = "ver", children }) {
  const [versao, setVersao] = useState(0);
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const sessao = sessaoAtual();

  if (sessao && modulo && !temPermissao(modulo, nivel)) {
    return (
      <div style={{ maxWidth: 480, background: T.branco, border: `1px solid ${T.linha}`, borderRadius: 12, padding: 24 }}>
        <Icone nome="cadeado" tamanho={22} cor={T.textoSec} />
        <h2 style={{ fontSize: 16, margin: "10px 0 6px" }}>Sem acesso a este módulo</h2>
        <p style={{ margin: 0, color: T.textoSec, fontSize: 13.5 }}>Peça a um administrador para liberar em Usuários e permissões.</p>
      </div>
    );
  }
  if (sessao) {
    return <SessaoCtx.Provider value={{ expirou: () => setVersao((v) => v + 1) }}><div key={versao}>{children}</div></SessaoCtx.Provider>;
  }

  const entrar = async (e) => {
    e.preventDefault();
    if (!senha) return;
    setEnviando(true); setErro("");
    const r = await platEntrar(usuario.usuario, senha);
    setEnviando(false);
    if (r?.erro) { setErro(r.erro); return; }
    setSenha("");
    setVersao((v) => v + 1);
  };
  return (
    <form onSubmit={entrar} style={{ maxWidth: 420, background: T.branco, border: `1px solid ${T.linha}`, borderRadius: 12, padding: 24, display: "grid", gap: 12 }}>
      <div style={{ width: 40, height: 40, borderRadius: 10, background: T.azulFundo, color: T.azul, display: "grid", placeItems: "center" }}><Icone nome="cadeado" /></div>
      <div>
        <h2 style={{ fontSize: 16, margin: 0 }}>Confirme sua senha</h2>
        <p style={{ margin: "4px 0 0", color: T.textoSec, fontSize: 13.5, lineHeight: 1.5 }}>Os módulos da Plataforma conferem o acesso no servidor. Digite a mesma senha do login.</p>
      </div>
      <input type="password" autoFocus autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Senha" style={campoEstilo} />
      <Aviso>{erro}</Aviso>
      <Botao type="submit" tipo="primario" desativado={enviando || !senha} cheio>{enviando ? "Conferindo…" : "Continuar"}</Botao>
    </form>
  );
}

// Erro dentro de um módulo não derruba o resto do sistema.
export class IsolarModulo extends Component {
  constructor(p) { super(p); this.state = { erro: null }; }
  static getDerivedStateFromError(erro) { return { erro }; }
  render() {
    if (!this.state.erro) return this.props.children;
    return (
      <div style={{ maxWidth: 520, background: T.branco, border: `1px solid ${T.linha}`, borderRadius: 12, padding: 24 }}>
        <h2 style={{ fontSize: 16, margin: "0 0 6px" }}>Este módulo encontrou um erro</h2>
        <p style={{ margin: "0 0 12px", color: T.textoSec, fontSize: 13.5 }}>O restante do sistema continua funcionando normalmente.</p>
        <Botao onClick={() => this.setState({ erro: null })} icone="desfazer">Tentar de novo</Botao>
      </div>
    );
  }
}

// Ajuda pros módulos: transforma sessão expirada em pedido de senha.
export function useTratarErro(setErro) {
  const { expirou } = useSessao();
  return (e) => {
    if (e instanceof SessaoExpirada) { expirou(); return; }
    setErro(e?.message || "Erro inesperado.");
  };
}

// Barra de baixo no celular: Início + atalhos do módulo atual (ou dos módulos, na tela inicial).
export function BarraInferiorPlataforma({ modulos, ativo, irPara }) {
  const atual = moduloDaPagina(modulos, ativo);
  const itens = [
    { id: "inicio", rotulo: "Início", icone: "visao" },
    ...(atual ? atual.itens.slice(0, 4) : modulos.slice(0, 4).map((m) => ({ id: m.inicio, rotulo: m.curto, icone: m.icone }))),
  ];
  return (
    <nav style={{ position: "fixed", bottom: 0, left: 0, right: 0, height: 60, zIndex: 800, background: T.branco, borderTop: `1px solid ${T.linha}`, display: "flex" }}>
      {itens.map((it) => {
        const sel = ativo === it.id;
        return (
          <button key={it.id} type="button" onClick={() => irPara(it.id)} style={{
            flex: 1, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3,
            background: "none", border: "none", borderTop: `2px solid ${sel ? T.azul : "transparent"}`, cursor: "pointer", fontFamily: "inherit",
            color: sel ? T.azul : T.textoSec, position: "relative",
          }}>
            <Icone nome={it.icone} tamanho={20} />
            <span style={{ fontSize: 10.5, fontWeight: sel ? 700 : 500, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: "0 2px" }}>{it.rotulo}</span>
            {it.badge ? <span style={{ position: "absolute", top: 6, left: "56%", minWidth: 16, height: 16, borderRadius: 8, background: T.amarelo, color: T.azulEscuro, fontSize: 10, fontWeight: 800, display: "grid", placeItems: "center", padding: "0 4px" }}>{it.badge}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}
