// Monitoramento Inteligente (Beta) — módulo isolado do sistema de solicitação.
// Se o motor de IA estiver desligado ou der erro, só esta aba é afetada.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, Bloqueado, guardarToken, MotorDesligado, tokenAtual } from "./motorApi";
import { K, botao } from "./estilo";
import Icone from "./Icone";
import AoVivo from "./AoVivo";
import Diagnostico from "./Diagnostico";
import Zonas from "./Zonas";
import VisaoGeral from "./VisaoGeral";
import Historico from "./Historico";

const ABAS = [
  { id: "visao-geral", label: "Visão geral" },
  { id: "ao-vivo", label: "Ao vivo" },
  { id: "zonas", label: "Zonas" },
  { id: "historico", label: "Histórico de visitas" },
  { id: "diagnostico", label: "Diagnóstico" },
];

export default function MonitoramentoModulo() {
  const [saude, setSaude] = useState(null);      // resposta de /api/saude
  const [offline, setOffline] = useState(false);
  const [liberado, setLiberado] = useState(!!tokenAtual());
  const [aba, setAba] = useState("ao-vivo");
  const irPara = useCallback((id) => setAba(id), []);
  const ultimoPing = useRef(0);

  const verificar = useCallback(async () => {
    try {
      const s = await api.saude();
      setSaude(s);
      setOffline(false);
      if (tokenAtual()) {
        try { await api.atividade(); setLiberado(true); } catch (e) { if (e instanceof Bloqueado) setLiberado(false); }
      }
    } catch (e) {
      if (e instanceof MotorDesligado) setOffline(true);
    }
  }, []);

  useEffect(() => { verificar(); }, [verificar]);

  // motor caiu? tenta de novo a cada 5 s sem travar nada
  useEffect(() => {
    if (!offline) return;
    const id = setInterval(verificar, 5000);
    return () => clearInterval(id);
  }, [offline, verificar]);

  const aoBloquear = useCallback(() => { guardarToken(null); setLiberado(false); }, []);

  // atividade do usuário mantém o módulo aberto (no máx. 1 aviso por minuto)
  const marcarAtividade = useCallback(() => {
    if (!liberado || Date.now() - ultimoPing.current < 60000) return;
    ultimoPing.current = Date.now();
    api.atividade().catch((e) => { if (e instanceof Bloqueado) aoBloquear(); });
  }, [liberado, aoBloquear]);

  const bloquearAgora = async () => {
    try { await api.bloquear(); } catch { /* já estava */ }
    aoBloquear();
  };

  return (
    <div onMouseMove={marcarAtividade} onKeyDown={marcarAtividade} onClick={marcarAtividade} style={{ maxWidth: 1440, margin: "0 auto", color: K.texto }}>
      {/* Cabeçalho do módulo */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: "-0.02em", color: K.azul }}>Monitoramento Inteligente</h1>
        <span style={{ fontSize: 11, fontWeight: 700, color: K.azul, background: "#E8EEFB", border: "1px solid #C9D6F2", borderRadius: 6, padding: "2px 7px" }}>Beta</span>
        <span style={{ fontSize: 13, color: K.textoSec }}>{saude?.unidade || "Ambiente de testes"}</span>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 }}>
          <EstadoMotor offline={offline} saude={saude} />
          {liberado && !offline ? (
            <button type="button" onClick={bloquearAgora} style={botao()}>
              <Icone nome="cadeado" tamanho={14} /> Bloquear
            </button>
          ) : null}
        </div>
      </div>

      {offline ? (
        <MotorOffline onTentar={verificar} />
      ) : !saude ? (
        <p style={{ color: K.textoSec }}>Procurando o motor de IA…</p>
      ) : !saude.modulo_ativo ? (
        <Aviso titulo="Módulo desativado neste computador" texto='Para ligar, mude "modulo_ativo" para true em monitoramento\dados\config.json e reinicie o motor.' />
      ) : !liberado ? (
        <Desbloqueio senhaConfigurada={saude.senha_configurada} onLiberado={() => { ultimoPing.current = Date.now(); setLiberado(true); }} />
      ) : (
        <>
          <div role="tablist" style={{ display: "flex", gap: 20, overflowX: "auto", borderBottom: `1px solid ${K.linha}`, marginBottom: 16 }}>
            {ABAS.map((a) => (
              <button key={a.id} role="tab" aria-selected={aba === a.id} type="button" onClick={() => setAba(a.id)} style={{
                background: "none", border: "none", padding: "8px 0", marginBottom: -1, cursor: "pointer", fontFamily: "inherit",
                fontSize: 14, whiteSpace: "nowrap", fontWeight: aba === a.id ? 700 : 500, color: aba === a.id ? K.azul : K.textoSec,
                borderBottom: `2px solid ${aba === a.id ? K.amarelo : "transparent"}`,
              }}>{a.label}</button>
            ))}
          </div>
          {aba === "visao-geral" ? <VisaoGeral onBloqueado={aoBloquear} irPara={irPara} />
            : aba === "ao-vivo" ? <AoVivo onBloqueado={aoBloquear} />
              : aba === "zonas" ? <Zonas onBloqueado={aoBloquear} />
                : aba === "historico" ? <Historico onBloqueado={aoBloquear} />
                  : <Diagnostico onBloqueado={aoBloquear} />}
        </>
      )}
    </div>
  );
}

function EstadoMotor({ offline, saude }) {
  const ok = !offline && saude;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: K.textoSec }}>
      <span style={{ width: 8, height: 8, borderRadius: "50%", background: ok ? K.verde : offline ? K.vermelho : K.textoTer }} />
      {ok ? `Motor de IA conectado · v${saude.versao}` : offline ? "Motor de IA desligado" : "Conectando…"}
    </span>
  );
}

function Aviso({ titulo, texto, children }) {
  return (
    <div style={{ background: K.branco, border: `1px solid ${K.linha}`, borderRadius: 12, padding: 24, maxWidth: 640 }}>
      <p style={{ margin: 0, fontWeight: 700, fontSize: 15 }}>{titulo}</p>
      <p style={{ margin: "6px 0 0", color: K.textoSec, fontSize: 14, lineHeight: 1.55 }}>{texto}</p>
      {children}
    </div>
  );
}

function MotorOffline({ onTentar }) {
  return (
    <Aviso
      titulo="O motor de IA não está ligado neste computador"
      texto="A câmera e a inteligência artificial rodam no próprio notebook, fora do site. O resto do sistema (pedidos, depósito) continua funcionando normalmente."
    >
      <ol style={{ margin: "14px 0 0", paddingLeft: 18, color: K.texto, fontSize: 14, lineHeight: 1.8 }}>
        <li>Abra a pasta <code>hiperafarma\monitoramento</code></li>
        <li>Dê dois cliques em <code>iniciar-motor.bat</code> e deixe a janela aberta</li>
        <li>Volte aqui — a tela conecta sozinha</li>
      </ol>
      <button type="button" onClick={onTentar} style={{ ...botao(), marginTop: 16 }}>
        <Icone nome="atualizar" tamanho={14} /> Tentar agora
      </button>
    </Aviso>
  );
}

function Desbloqueio({ senhaConfigurada, onLiberado }) {
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  if (!senhaConfigurada) {
    return <Aviso titulo="Senha do módulo ainda não definida" texto="No notebook, rode monitoramento\trocar-senha.bat (ou feche e abra o iniciar-motor.bat) e crie a senha. Ela nunca é digitada no site pela primeira vez." />;
  }

  const enviar = async (e) => {
    e.preventDefault();
    if (!senha || enviando) return;
    setEnviando(true);
    setErro("");
    try {
      const r = await api.desbloquear(senha);
      guardarToken(r.token);
      setSenha("");
      onLiberado();
    } catch (err) {
      setErro(err.message || "Não foi possível desbloquear.");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <form onSubmit={enviar} style={{ background: K.branco, border: `1px solid ${K.linha}`, borderRadius: 12, padding: 28, maxWidth: 400 }}>
      <div style={{ width: 40, height: 40, borderRadius: 10, background: "#E8EEFB", color: K.azul, display: "grid", placeItems: "center", marginBottom: 14 }}>
        <Icone nome="cadeado" tamanho={20} />
      </div>
      <p style={{ margin: 0, fontWeight: 700, fontSize: 16 }}>Acesso restrito</p>
      <p style={{ margin: "4px 0 18px", color: K.textoSec, fontSize: 13, lineHeight: 1.5 }}>Digite a senha do Monitoramento Inteligente. O módulo bloqueia sozinho depois de um tempo sem uso.</p>
      <input
        type="password" autoComplete="current-password" autoFocus value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Senha do módulo"
        style={{ width: "100%", height: 40, padding: "0 12px", border: `1px solid ${K.linhaForte}`, borderRadius: 8, fontSize: 14, fontFamily: "inherit", boxSizing: "border-box" }}
      />
      {erro ? <p role="alert" style={{ margin: "10px 0 0", color: K.vermelho, fontSize: 13 }}>{erro}</p> : null}
      <button type="submit" disabled={enviando || !senha} style={{ ...botao("primario", enviando || !senha), width: "100%", justifyContent: "center", height: 40, marginTop: 14 }}>
        {enviando ? "Conferindo…" : "Desbloquear"}
      </button>
    </form>
  );
}
