// Histórico de visitas: cada linha é uma visita (porta pra dentro ... porta pra fora), com a linha do tempo.
import { Fragment, useCallback, useEffect, useState } from "react";
import { api, Bloqueado } from "./motorApi";
import { K, cartao, fmtSeg, hoje, hora, num } from "./estilo";

const STATUS = {
  concluida: { txt: "Concluída", cor: K.verde, fundo: "#DCFCE7" },
  em_andamento: { txt: "Em andamento", cor: K.azulClaro, fundo: "#E0E9FB" },
  inconclusiva: { txt: "Inconclusiva", cor: "#92400E", fundo: "#FEF3C7" },
};
// compra provável é sempre estimativa (caixa, atendimento, sacola na saída)
const VENDA = {
  provavel: { txt: "Provável", cor: K.verde, fundo: "#DCFCE7" },
  verificar: { txt: "Conferir", cor: "#92400E", fundo: "#FEF3C7" },
  sem_sinal: { txt: "Sem sinal", cor: K.textoSec, fundo: K.fundo },
};
const FILTROS = [["", "Todas"], ["concluida", "Concluídas"], ["em_andamento", "Em andamento"], ["inconclusiva", "Inconclusivas"]];

export default function Historico({ onBloqueado }) {
  const [dia, setDia] = useState(hoje());
  const [status, setStatus] = useState("");
  const [lista, setLista] = useState(null);
  const [aberta, setAberta] = useState(null);
  const [detalhe, setDetalhe] = useState(null);
  const [erro, setErro] = useState("");

  const tratar = useCallback((e) => { if (e instanceof Bloqueado) onBloqueado(); else setErro(e.message); }, [onBloqueado]);

  const carregar = useCallback(async () => {
    try { setLista((await api.visitas(dia, status || null)).visitas); setErro(""); } catch (e) { tratar(e); }
  }, [dia, status, tratar]);
  useEffect(() => {
    carregar();
    if (dia !== hoje()) return undefined;
    const id = setInterval(carregar, 8000);
    return () => clearInterval(id);
  }, [carregar, dia]);

  const abrir = async (v) => {
    if (aberta === v.id) { setAberta(null); return; }
    setAberta(v.id); setDetalhe(null);
    try { setDetalhe(await api.visita(v.id)); } catch (e) { tratar(e); }
  };

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <input type="date" value={dia} max={hoje()} onChange={(e) => setDia(e.target.value || hoje())} aria-label="Dia"
          style={{ height: 34, border: `1px solid ${K.linhaForte}`, borderRadius: 8, padding: "0 10px", fontFamily: "inherit", fontSize: 13 }} />
        <div role="group" aria-label="Filtrar" style={{ display: "inline-flex", border: `1px solid ${K.linhaForte}`, borderRadius: 8, overflow: "hidden" }}>
          {FILTROS.map(([id, l]) => (
            <button key={id} type="button" aria-pressed={status === id} onClick={() => setStatus(id)} style={{
              height: 32, padding: "0 12px", border: "none", fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer",
              background: status === id ? K.azul : K.branco, color: status === id ? K.branco : K.textoSec,
            }}>{l}</button>
          ))}
        </div>
        <span style={{ marginLeft: "auto", fontSize: 12, color: K.textoTer }}>{lista ? `${lista.length} visita(s)` : ""} · guardado por 7 dias, sem imagens</span>
      </div>
      {erro ? <p role="alert" style={{ margin: 0, color: K.vermelho, fontSize: 13 }}>{erro}</p> : null}

      <div style={{ ...cartao, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, minWidth: 900 }}>
          <thead>
            <tr style={{ textAlign: "left", color: K.textoTer, fontSize: 11, textTransform: "uppercase", letterSpacing: "0.04em" }}>
              {["Visita", "Pessoa", "Entrada", "Saída", "Permanência", "Caixa", "Atendimento", "Fila", "Compra", "Situação"].map((h) => (
                <th key={h} style={{ padding: "10px 12px", borderBottom: `1px solid ${K.linha}`, fontWeight: 600 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lista && lista.length === 0 ? (
              <tr><td colSpan={10} style={{ padding: 20, color: K.textoTer, textAlign: "center" }}>Nenhuma visita neste dia{status ? " com esse filtro" : ""}.</td></tr>
            ) : null}
            {(lista || []).map((v) => {
              const st = STATUS[v.status] || STATUS.inconclusiva;
              return (
                <Fragment key={v.id}>
                  <tr onClick={() => abrir(v)} style={{ cursor: "pointer", background: aberta === v.id ? "#F1F5FE" : "transparent" }}>
                    <td style={td}><b>{num(v.numero)}</b></td>
                    <td style={td}>Cliente {num(v.cliente)}</td>
                    <td style={tdMono}>{hora(v.entrada)}</td>
                    <td style={tdMono}>{hora(v.saida)}</td>
                    <td style={tdMono}>{fmtSeg(v.permanencia_s)}</td>
                    <td style={td}>{v.passou_caixa ? <>Sim · {fmtSeg(v.t_caixa)}</> : <span style={{ color: K.textoTer }}>Não</span>}</td>
                    <td style={td}>{v.passou_atendimento ? fmtSeg(v.t_atendimento) : <span style={{ color: K.textoTer }}>—</span>}</td>
                    <td style={td}>{v.passou_fila ? fmtSeg(v.t_fila) : <span style={{ color: K.textoTer }}>—</span>}</td>
                    <td style={{ ...td, whiteSpace: "normal", minWidth: 150 }}>
                      {VENDA[v.venda] ? (
                        <>
                          <span style={{ fontSize: 12, fontWeight: 700, color: VENDA[v.venda].cor, background: VENDA[v.venda].fundo, borderRadius: 6, padding: "2px 8px", whiteSpace: "nowrap" }}>{VENDA[v.venda].txt}</span>
                          {v.venda_motivo ? <span style={{ display: "block", fontSize: 11.5, color: K.textoTer, marginTop: 2 }}>{v.venda_motivo}</span> : null}
                        </>
                      ) : <span style={{ color: K.textoTer }}>—</span>}
                    </td>
                    <td style={td}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: st.cor, background: st.fundo, borderRadius: 6, padding: "2px 8px", whiteSpace: "nowrap" }}>{st.txt}</span>
                      {v.motivo ? <span style={{ display: "block", fontSize: 11.5, color: K.textoTer, marginTop: 2 }}>{v.motivo}</span> : null}
                    </td>
                  </tr>
                  {aberta === v.id ? (
                    <tr><td colSpan={10} style={{ padding: "4px 24px 16px", background: "#F8FAFE", borderBottom: `1px solid ${K.linha}` }}>
                      {!detalhe ? <span style={{ color: K.textoTer, fontSize: 12.5 }}>Carregando…</span> : (
                        <ol style={{ listStyle: "none", margin: "8px 0 0", padding: 0, borderLeft: `2px solid ${K.linhaForte}` }}>
                          {detalhe.linha_do_tempo.map((p, i) => (
                            <li key={i} style={{ position: "relative", padding: "4px 0 4px 16px", fontSize: 13 }}>
                              <span style={{ position: "absolute", left: -5, top: 10, width: 8, height: 8, borderRadius: "50%", background: K.azul }} />
                              <span style={{ fontFamily: "monospace", color: K.textoSec, marginRight: 10 }}>{hora(p.t)}</span>{p.texto}
                            </li>
                          ))}
                        </ol>
                      )}
                    </td></tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const td = { padding: "10px 12px", borderBottom: `1px solid ${K.fundo}`, whiteSpace: "nowrap" };
const tdMono = { ...td, fontVariantNumeric: "tabular-nums" };
