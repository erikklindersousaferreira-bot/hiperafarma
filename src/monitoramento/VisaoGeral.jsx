// Visão geral do dia: entradas, saídas, quem está na loja, tempo de permanência e passagem no caixa.
// Só conta clientes (atendentes ficam fora). Visitas sem entrada ou sem saída confirmadas ficam como inconclusivas.
import { useCallback, useEffect, useState } from "react";
import { api, Bloqueado } from "./motorApi";
import { K, cartao, fmtSeg, hoje, rotulo } from "./estilo";
import Icone from "./Icone";

export default function VisaoGeral({ onBloqueado, irPara }) {
  const [dia, setDia] = useState(hoje());
  const [d, setD] = useState(null);
  const [erro, setErro] = useState("");

  const carregar = useCallback(async () => {
    try { setD(await api.visaoGeral(dia)); setErro(""); } catch (e) {
      if (e instanceof Bloqueado) onBloqueado(); else setErro(e.message);
    }
  }, [dia, onBloqueado]);

  useEffect(() => {
    carregar();
    if (dia !== hoje()) return undefined;
    const id = setInterval(carregar, 5000);
    return () => clearInterval(id);
  }, [carregar, dia]);

  const vivo = d?.ao_vivo;
  const semPorta = d && d.zonas_configuradas === 0;
  const maxHora = Math.max(1, ...(d?.por_hora || []).map((h) => Math.max(h.entradas, h.saidas)));
  const comDados = (d?.por_hora || []).filter((h) => h.entradas || h.saidas).map((h) => h.hora);
  const de = Math.min(7, ...comDados), ate = Math.max(22, ...comDados);
  const horas = (d?.por_hora || []).filter((h) => h.hora >= de && h.hora <= ate);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <input type="date" value={dia} max={hoje()} onChange={(e) => setDia(e.target.value || hoje())} aria-label="Dia"
          style={{ height: 34, border: `1px solid ${K.linhaForte}`, borderRadius: 8, padding: "0 10px", fontFamily: "inherit", fontSize: 13 }} />
        {dia === hoje() ? <span style={{ fontSize: 12, color: K.textoSec }}>Atualiza sozinho a cada 5 s</span> : null}
        <span style={{ marginLeft: "auto", fontSize: 12, color: K.textoTer }}>Ambiente de testes · só clientes (atendentes fora da conta)</span>
      </div>

      {semPorta ? (
        <div style={{ ...cartao, padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, borderColor: "#FCD34D", background: "#FFFBEB" }}>
          <Icone nome="alerta" tamanho={16} cor="#B45309" />
          <span style={{ fontSize: 13, color: "#78350F" }}>Nenhuma zona marcada nesta câmera. Marque a <b>porta</b> e o <b>caixa</b> para começar a contar.</span>
          <button type="button" onClick={() => irPara("zonas")} style={{ marginLeft: "auto", height: 30, padding: "0 12px", borderRadius: 7, border: "1px solid #F59E0B", background: "#fff", fontFamily: "inherit", fontWeight: 600, fontSize: 12.5, cursor: "pointer" }}>Marcar zonas</button>
        </div>
      ) : null}
      {erro ? <p role="alert" style={{ margin: 0, color: K.vermelho, fontSize: 13 }}>{erro}</p> : null}

      {/* Agora */}
      <div className="mi-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12 }}>
        <style>{`@media (max-width: 900px) { .mi-kpis { grid-template-columns: repeat(2, minmax(0,1fr)) !important; } }`}</style>
        <Kpi titulo="Entradas" valor={d?.entradas} icone="porta" />
        <Kpi titulo="Saídas" valor={d?.saidas} icone="porta" />
        <Kpi titulo="Na loja agora" valor={vivo ? vivo.clientes_na_loja : "—"} sub={vivo ? `${vivo.no_caixa_agora} no caixa · ${vivo.atendentes_na_imagem} atendente(s) na imagem` : "câmera parada"} destaque />
        <Kpi titulo="Passaram no caixa" valor={d?.passaram_caixa} sub={d?.entradas ? `${Math.round((100 * d.passaram_caixa) / d.entradas)}% das entradas` : null} icone="relogio" />
      </div>

      <div className="mi-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12 }}>
        <Kpi titulo="Permanência média" valor={fmtSeg(d?.permanencia_media_s)} sub={d?.permanencia_mediana_s != null ? `mediana ${fmtSeg(d.permanencia_mediana_s)} · maior ${fmtSeg(d.permanencia_maior_s)}` : "só visitas concluídas"} />
        <Kpi titulo="Tempo médio no caixa" valor={fmtSeg(d?.caixa_medio_s)} />
        <Kpi titulo="Tempo médio no atendimento" valor={fmtSeg(d?.atendimento_medio_s)} />
        <Kpi titulo="Tempo médio na fila" valor={fmtSeg(d?.fila_medio_s)} />
      </div>

      {/* Compra provável: sempre estimativa */}
      <div className="mi-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12 }}>
        <Kpi titulo="Compras prováveis" valor={d?.compras_provaveis} sub="passou no caixa ou foi atendido (+ sacola na saída)" destaque />
        <Kpi titulo="Conversão estimada" valor={d?.conversao_estimada_pct != null ? `${d.conversao_estimada_pct}%` : "—"} sub="compras prováveis ÷ visitas concluídas" />
        <Kpi titulo="Para conferir" valor={d?.verificar} sub="saiu com objeto sem passar no caixa" />
        <Kpi titulo="Visitas concluídas" valor={d?.visitas_concluidas} sub="entrou e saiu pela porta" />
      </div>

      <div className="mi-meio" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 300px", gap: 12 }}>
        <style>{`@media (max-width: 1000px) { .mi-meio { grid-template-columns: minmax(0,1fr) !important; } }`}</style>
        {/* Por hora */}
        <div style={{ ...cartao, padding: 16, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 14 }}>
            <span style={rotulo}>Movimento por hora</span>
            <Legenda cor={K.azul} texto="Entradas" />
            <Legenda cor="#9DB4E8" texto="Saídas" />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${horas.length}, minmax(0, 1fr))`, gap: 4, alignItems: "end", height: 170 }}>
            {horas.map((h) => (
              <div key={h.hora} title={`${h.hora}h: ${h.entradas} entradas, ${h.saidas} saídas`} style={{ display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 2, height: "100%" }}>
                <Barra v={h.entradas} max={maxHora} cor={K.azul} />
                <Barra v={h.saidas} max={maxHora} cor="#9DB4E8" />
              </div>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${horas.length}, minmax(0, 1fr))`, gap: 4, marginTop: 6, borderTop: `1px solid ${K.linha}`, paddingTop: 4 }}>
            {horas.map((h) => <span key={h.hora} style={{ fontSize: 10.5, color: K.textoTer, textAlign: "center" }}>{h.hora % 2 === 0 ? `${h.hora}h` : ""}</span>)}
          </div>
        </div>

        {/* Visitas */}
        <div style={{ ...cartao, padding: 16 }}>
          <span style={rotulo}>Visitas do dia</span>
          <Linha cor={K.verde} texto="Concluídas" valor={d?.visitas_concluidas} dica="Entrou e saiu pela porta" />
          <Linha cor={K.azulClaro} texto="Em andamento" valor={d?.visitas_em_andamento} dica="Entrou e ainda não saiu" />
          <Linha cor={K.amarelo} texto="Inconclusivas" valor={d?.visitas_inconclusivas} dica="Faltou a entrada ou a saída: a IA não chuta" />
          <button type="button" onClick={() => irPara("historico")} style={{ marginTop: 12, width: "100%", height: 32, borderRadius: 8, border: `1px solid ${K.linhaForte}`, background: K.branco, fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <Icone nome="lista" tamanho={14} /> Ver histórico de visitas
          </button>
        </div>
      </div>

      {vivo?.em_andamento_tempos_s?.length ? (
        <div style={{ ...cartao, padding: 16 }}>
          <span style={rotulo}>Quem está na loja agora (tempo desde a entrada)</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
            {vivo.em_andamento_tempos_s.map((s, i) => (
              <span key={i} style={{ fontSize: 13, fontWeight: 600, padding: "4px 10px", borderRadius: 14, background: s > 900 ? "#FEF3C7" : K.fundo, color: K.texto }}>{fmtSeg(s)}</span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Kpi({ titulo, valor, sub, destaque }) {
  return (
    <div style={{ ...cartao, padding: "14px 16px", minWidth: 0, borderTop: destaque ? `3px solid ${K.amarelo}` : cartao.border }}>
      <div style={{ ...rotulo, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{titulo}</div>
      <div style={{ fontSize: 26, fontWeight: 800, color: K.azul, marginTop: 6, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>{valor ?? "—"}</div>
      {sub ? <div style={{ fontSize: 12, color: K.textoSec, marginTop: 2 }}>{sub}</div> : null}
    </div>
  );
}

function Barra({ v, max, cor }) {
  return <span style={{ width: "42%", maxWidth: 14, height: `${(v / max) * 100}%`, minHeight: v ? 3 : 0, background: cor, borderRadius: "3px 3px 0 0" }} />;
}

function Legenda({ cor, texto }) {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, color: K.textoSec }}><span style={{ width: 10, height: 10, borderRadius: 2, background: cor }} />{texto}</span>;
}

function Linha({ cor, texto, valor, dica }) {
  return (
    <div title={dica} style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 0", borderBottom: `1px solid ${K.fundo}` }}>
      <span style={{ width: 8, height: 8, borderRadius: "50%", background: cor }} />
      <span style={{ fontSize: 13.5 }}>{texto}</span>
      <span style={{ marginLeft: "auto", fontSize: 18, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{valor ?? "—"}</span>
    </div>
  );
}
