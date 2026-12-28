// Tela da FARMÁCIA: pedir materiais de consumo (água, limpeza, papel...) para a central
// e acompanhar o que foi pedido e enviado.
import { useCallback, useEffect, useMemo, useState } from "react";
import { rpc } from "./api";
import { useTratarErro } from "./Shell";
import { T, Icone, Botao, Etiqueta, Aviso, Carregando, campoEstilo, dataHora, dataBR, numero, useCelular } from "./ui";

const STATUS = {
  pendente: { nome: "Aguardando a central", tom: "laranja" },
  atendida: { nome: "Enviado", tom: "verde" },
  recusada: { nome: "Não atendido", tom: "vermelho" },
  cancelada: { nome: "Cancelado", tom: "neutro" },
};

export default function PedirMateriais() {
  const celular = useCelular();
  const [d, setD] = useState(null);
  const [aba, setAba] = useState("pedir");
  const [qtd, setQtd] = useState({});
  const [busca, setBusca] = useState("");
  const [obs, setObs] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [enviando, setEnviando] = useState(false);
  const tratar = useTratarErro(setErro);

  const ler = useCallback(async () => {
    try { setD(await rpc("mat_farmacia_catalogo")); } catch (e) { tratar(e); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ler(); }, [ler]);

  const grupos = useMemo(() => {
    if (!d) return [];
    const g = new Map();
    for (const m of d.materiais) {
      if (busca && !m.nome.toLowerCase().includes(busca.toLowerCase())) continue;
      if (!g.has(m.categoria)) g.set(m.categoria, []);
      g.get(m.categoria).push(m);
    }
    return [...g.entries()];
  }, [d, busca]);

  const escolhidos = d ? d.materiais.filter((m) => qtd[m.id] > 0) : [];
  const mudar = (id, v) => setQtd((q) => ({ ...q, [id]: Math.max(0, Math.min(9999, v)) }));
  const pendentes = d ? d.solicitacoes.filter((s) => s.status === "pendente").length : 0;

  const enviar = async () => {
    setEnviando(true); setErro(""); setOk("");
    try {
      await rpc("mat_solicitacao_criar", { p_dados: { observacao: obs, itens: escolhidos.map((m) => ({ material_id: m.id, quantidade: qtd[m.id] })) } });
      setQtd({}); setObs(""); setOk("Pedido enviado para a central.");
      await ler(); setAba("meus");
    } catch (e) { tratar(e); }
    setEnviando(false);
  };
  const cancelar = async (id) => {
    try { await rpc("mat_solicitacao_cancelar", { p_id: id }); await ler(); } catch (e) { tratar(e); }
  };

  if (!d) return erro ? <Aviso>{erro}</Aviso> : <Carregando />;

  return (
    <div style={{ maxWidth: 860, paddingBottom: escolhidos.length && aba === "pedir" ? 90 : 0 }}>
      <h2 style={{ margin: "0 0 4px", fontSize: celular ? 22 : 26, fontWeight: 800, color: T.texto }}>Materiais</h2>
      <p style={{ margin: "0 0 16px", color: T.textoSec, fontSize: 14 }}>Peça à central água, material de limpeza, papel e outros itens de uso da loja.</p>

      <div role="tablist" style={{ display: "flex", gap: 18, borderBottom: `1px solid ${T.linha}`, marginBottom: 16 }}>
        {[["pedir", "Fazer pedido"], ["meus", `Meus pedidos${pendentes ? ` (${pendentes})` : ""}`]].map(([id, l]) => (
          <button key={id} type="button" role="tab" aria-selected={aba === id} onClick={() => setAba(id)} style={{
            background: "none", border: "none", padding: "8px 0", marginBottom: -1, cursor: "pointer", fontFamily: "inherit", fontSize: 14,
            fontWeight: aba === id ? 700 : 500, color: aba === id ? T.azul : T.textoSec, borderBottom: `2px solid ${aba === id ? T.azul : "transparent"}`,
          }}>{l}</button>
        ))}
      </div>
      <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
        <Aviso>{erro}</Aviso>
        <Aviso tom="ok">{ok}</Aviso>
      </div>

      {aba === "pedir" ? (
        <>
          <div style={{ position: "relative", marginBottom: 14 }}>
            <span style={{ position: "absolute", left: 11, top: 10, color: T.textoTer }}><Icone nome="lupa" tamanho={16} /></span>
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar material" aria-label="Buscar material" style={{ ...campoEstilo, height: 40, paddingLeft: 36 }} />
          </div>
          {!d.materiais.length ? <Aviso tom="alerta">A central ainda não cadastrou materiais.</Aviso> : null}
          <div style={{ display: "grid", gap: 14 }}>
            {grupos.map(([c, lista]) => (
              <section key={c} style={{ background: T.branco, border: `1px solid ${T.linha}`, borderRadius: 12, overflow: "hidden" }}>
                <div style={{ padding: "10px 14px", fontSize: 12, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: T.textoSec, background: T.fundo, borderBottom: `1px solid ${T.linha}` }}>{c}</div>
                {lista.map((m) => {
                  const q = qtd[m.id] || 0;
                  return (
                    <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 14px", borderTop: `1px solid ${T.linha}`, background: q ? T.azulFundo : T.branco }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 600, color: T.texto }}>{m.nome}</div>
                        <div style={{ fontSize: 12, color: T.textoTer }}>{m.unidade}{m.ultimo_recebido ? ` · último recebido em ${dataBR(m.ultimo_recebido)}` : ""}</div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <button type="button" aria-label={`Menos ${m.nome}`} onClick={() => mudar(m.id, q - 1)} disabled={!q} style={passo(!q)}><Icone nome="menos" tamanho={16} /></button>
                        <input value={q || ""} onChange={(e) => mudar(m.id, parseInt(e.target.value.replace(/\D/g, "") || "0", 10))} inputMode="numeric" placeholder="0" aria-label={`Quantidade de ${m.nome}`}
                          style={{ ...campoEstilo, width: 54, height: 36, textAlign: "center", fontWeight: 700, padding: 0 }} />
                        <button type="button" aria-label={`Mais ${m.nome}`} onClick={() => mudar(m.id, q + 1)} style={passo(false)}><Icone nome="mais" tamanho={16} /></button>
                      </div>
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
          {escolhidos.length ? (
            <div style={{ position: "fixed", left: 0, right: 0, bottom: celular ? 60 : 0, zIndex: 700, background: T.branco, borderTop: `1px solid ${T.linha}`, boxShadow: "0 -4px 16px rgba(15,23,42,0.06)" }}>
              <div style={{ maxWidth: 860, margin: "0 auto", padding: "10px 16px", display: "flex", gap: 10, alignItems: "center", flexWrap: celular ? "wrap" : "nowrap", marginLeft: celular ? 0 : "max(16px, calc(240px + 32px))" }}>
                <input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Observação (opcional)" aria-label="Observação" style={{ ...campoEstilo, flex: 1, minWidth: 160 }} />
                <Botao tipo="primario" icone="envio" onClick={enviar} desativado={enviando} estilo={{ height: 38, whiteSpace: "nowrap", flex: celular ? "1 1 100%" : "none" }}>
                  {enviando ? "Enviando…" : `Enviar pedido (${escolhidos.length} ${escolhidos.length === 1 ? "item" : "itens"})`}
                </Botao>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {!d.solicitacoes.length ? <p style={{ color: T.textoSec, fontSize: 14 }}>Você ainda não pediu materiais.</p> : null}
          {d.solicitacoes.map((s) => (
            <div key={s.id} style={{ background: T.branco, border: `1px solid ${T.linha}`, borderRadius: 12, padding: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Etiqueta tom={STATUS[s.status].tom}>{STATUS[s.status].nome}</Etiqueta>
                <span style={{ fontSize: 12.5, color: T.textoSec }}>Pedido em {dataHora(s.criado_em)}</span>
                {s.status === "pendente" ? <span style={{ marginLeft: "auto" }}><Botao pequeno tipo="fantasma" onClick={() => cancelar(s.id)}>Cancelar pedido</Botao></span> : null}
              </div>
              <div style={{ marginTop: 10, display: "grid", gap: 3, fontSize: 13.5 }}>
                {(s.status === "atendida" ? s.enviado : s.itens).map((i, k) => <span key={k}><b>{numero(i.quantidade)}</b> {i.unidade} · {i.material}</span>)}
              </div>
              {s.status === "atendida" ? <div style={{ fontSize: 12.5, color: T.textoSec, marginTop: 8 }}>Enviado em {dataHora(s.respondido_em)}. A lista acima é o que a central mandou.</div> : null}
              {s.observacao ? <div style={{ fontSize: 12.5, color: T.textoSec, marginTop: 6 }}>Sua observação: {s.observacao}</div> : null}
              {s.resposta ? <div style={{ fontSize: 13, color: T.texto, marginTop: 6, background: T.fundo, borderRadius: 8, padding: "8px 10px" }}>Resposta da central: {s.resposta}</div> : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const passo = (desligado) => ({
  width: 36, height: 36, borderRadius: 8, border: `1px solid ${T.linhaForte}`, background: T.branco, color: desligado ? T.textoTer : T.azul,
  display: "grid", placeItems: "center", cursor: desligado ? "default" : "pointer",
});
