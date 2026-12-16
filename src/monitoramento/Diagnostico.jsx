// Diagnóstico técnico do motor de IA (atualiza a cada 2 s).
import { useEffect, useState } from "react";
import { api, Bloqueado } from "./motorApi";
import { K, fonteMono, num, rotulo } from "./estilo";

export default function Diagnostico({ onBloqueado }) {
  const [d, setD] = useState(null);
  const [historico, setHistorico] = useState([]);
  const [erro, setErro] = useState("");

  useEffect(() => {
    let vivo = true;
    const ler = async () => {
      try {
        const [x, ev] = await Promise.all([api.diagnostico(), api.eventos()]);
        if (!vivo) return;
        setD(x); setHistorico(ev.historico); setErro("");
      } catch (e) {
        if (e instanceof Bloqueado) onBloqueado(); else if (vivo) setErro(e.message);
      }
    };
    ler();
    const id = setInterval(ler, 2000);
    return () => { vivo = false; clearInterval(id); };
  }, [onBloqueado]);

  if (!d) return <p style={{ color: erro ? K.vermelho : K.textoSec }}>{erro || "Lendo o motor…"}</p>;
  const r = d.rastreamento || {};

  const grupos = [
    ["Desempenho", [
      ["FPS da câmera", d.fps_camera],
      ["FPS da IA", d.fps_ia],
      ["Tempo da IA por quadro", `${d.inferencia_ms} ms`],
      ["Olhar de perto (sacola)", d.modelo_zoom ? `${d.modelo_zoom} · ${d.zoom_ms} ms` : "desligado (falta o modelo yolox_s)"],
      ["Atraso câmera → painel", `${d.latencia_ms} ms`],
      ["Resolução", d.resolucao || "—"],
    ]],
    ["Recursos do notebook", [
      ["CPU total", `${d.cpu_sistema_pct}%`],
      ["CPU do motor", `${d.cpu_motor_pct}%`],
      ["Memória do motor", `${d.memoria_motor_mb} MB`],
      ["Memória total usada", `${d.memoria_sistema_pct}%`],
      ["Placa de vídeo", d.gpu],
    ]],
    ["Rastreamento (sessão atual)", [
      ["Pessoas agora", d.pessoas_agora],
      ["Números dados (confirmadas)", r.confirmadas ?? 0],
      ["Perdidas (sumiram > 0,7 s)", r.perdidas ?? 0],
      ["Reconhecidas de novo", r.recuperadas ?? 0],
      ["Inconclusivas", r.inconclusivas ?? 0],
      ["Detecções descartadas (ruído)", r.descartadas ?? 0],
    ]],
    ["Comunicação", [
      ["Câmera", `${(d.camera_status || "").replace("_", " ")}${d.camera_reconexoes ? ` · ${d.camera_reconexoes} reconexões` : ""}`],
      ["Vídeo no painel", d.painel_conectado ? `conectado · último quadro há ${d.ultimo_envio_s ?? "—"} s` : "desconectado"],
      ["Modelo", `${d.modelo} (${d.entrada_modelo})`],
      ["Processamento", d.processador_ia],
      ["Motor ligado há", fmtDur(d.motor_ligado_ha_s)],
      ["Versão · dispositivo", `${d.versao} · ${d.dispositivo}`],
    ]],
  ];

  const gravar = async () => {
    try { setD(await api.gravarTeste(90)); setErro(""); } catch (e) { if (e instanceof Bloqueado) onBloqueado(); else setErro(e.message); }
  };

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {/* Teste gravado: só números, nunca imagem */}
      <section style={{ background: K.branco, border: `1px solid ${K.linha}`, borderRadius: 10, padding: 16 }}>
        <p style={{ ...rotulo, margin: 0 }}>Teste de entrada, saída e sacola</p>
        <p style={{ margin: "6px 0 12px", fontSize: 13, color: K.textoSec, lineHeight: 1.5 }}>
          Clique em gravar e, nos próximos 90 segundos, faça o teste: entre pela porta, vá até o caixa, pegue a sacola e saia.
          O motor guarda só posições e eventos (nenhuma imagem) num arquivo no notebook, pra ajustar as regras.
        </p>
        {d.gravando_restante_s != null ? (
          <p role="status" style={{ margin: 0, fontWeight: 700, color: K.vermelho }}>Gravando… faltam {d.gravando_restante_s} s</p>
        ) : (
          <button type="button" onClick={gravar} style={{ height: 34, padding: "0 14px", borderRadius: 8, border: `1px solid ${K.azul}`, background: K.azul, color: K.branco, fontWeight: 600, fontFamily: "inherit", cursor: "pointer" }}>
            Gravar teste de 90 s
          </button>
        )}
        {d.ultima_gravacao && d.gravando_restante_s == null ? (
          <p style={{ margin: "10px 0 0", fontSize: 13, color: K.verde }}>Pronto: <code>monitoramento\dados\{d.ultima_gravacao}</code> — avise no chat que eu leio.</p>
        ) : null}
        {erro ? <p role="alert" style={{ margin: "10px 0 0", fontSize: 13, color: K.vermelho }}>{erro}</p> : null}
      </section>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16 }}>
        {grupos.map(([titulo, linhas]) => (
          <section key={titulo} style={{ background: K.branco, border: `1px solid ${K.linha}`, borderRadius: 10 }}>
            <p style={{ ...rotulo, margin: 0, padding: "12px 16px", borderBottom: `1px solid ${K.linha}` }}>{titulo}</p>
            <dl style={{ margin: 0 }}>
              {linhas.map(([k, v]) => (
                <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 16px", borderBottom: `1px solid ${K.fundo}`, fontSize: 13 }}>
                  <dt style={{ color: K.textoSec }}>{k}</dt>
                  <dd style={{ margin: 0, fontFamily: fonteMono, textAlign: "right" }}>{String(v)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>

      <section style={{ background: K.branco, border: `1px solid ${K.linha}`, borderRadius: 10 }}>
        <p style={{ ...rotulo, margin: 0, padding: "12px 16px", borderBottom: `1px solid ${K.linha}` }}>Erros de processamento</p>
        {d.erros?.length ? (
          <ul style={{ margin: 0, padding: "8px 16px", listStyle: "none", fontFamily: fonteMono, fontSize: 12, color: K.vermelho }}>
            {d.erros.map((e, i) => <li key={i}>{new Date(e.t * 1000).toLocaleTimeString("pt-BR")} — {e.erro}</li>)}
          </ul>
        ) : <p style={{ margin: 0, padding: "12px 16px", fontSize: 13, color: K.textoTer }}>Nenhum erro.</p>}
      </section>

      <section style={{ background: K.branco, border: `1px solid ${K.linha}`, borderRadius: 10 }}>
        <p style={{ ...rotulo, margin: 0, padding: "12px 16px", borderBottom: `1px solid ${K.linha}` }}>Registro do rastreamento (guardado {`no notebook, ${7} dias`})</p>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", color: K.textoTer }}>
                <th style={th}>Hora</th><th style={th}>Evento</th><th style={th}>Cliente</th><th style={th}>Detalhe</th>
              </tr>
            </thead>
            <tbody>
              {historico.length === 0 ? <tr><td colSpan={4} style={{ ...td, color: K.textoTer }}>Nada registrado ainda.</td></tr> : null}
              {historico.map((e, i) => (
                <tr key={i}>
                  <td style={{ ...td, fontFamily: fonteMono }}>{new Date(e.t * 1000).toLocaleString("pt-BR")}</td>
                  <td style={td}>{e.tipo}</td>
                  <td style={td}>{e.cliente ? num(e.cliente) : "—"}</td>
                  <td style={{ ...td, color: K.textoSec }}>{e.detalhe || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

const th = { padding: "8px 16px", fontWeight: 600, fontSize: 12, borderBottom: `1px solid ${K.linha}` };
const td = { padding: "7px 16px", borderBottom: `1px solid ${K.fundo}`, whiteSpace: "nowrap" };

function fmtDur(s) {
  if (s == null) return "—";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}
