// Controle de Materiais e Redução de Desperdícios — etapa 1
// Cadastro, entradas (compras), distribuição às farmácias, compras feitas pelas farmácias e
// histórico por farmácia. Material de consumo interno (limpeza, água, papel...), NÃO medicamentos.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { rpc, temPermissao } from "./api";
import { analisar } from "./inteligencia";
import { useTratarErro } from "./Shell";
import {
  T, Icone, Botao, Campo, Cartao, Indicador, Etiqueta, Tabela, Janela, Aviso, Titulo, Carregando, Grade,
  campoEstilo, moeda, numero, dataBR, dataHora, hojeISO, mesNome, useCelular,
} from "./ui";

const TIPOS = {
  entrada: { nome: "Entrada na central", tom: "azul" },
  distribuicao: { nome: "Envio para farmácia", tom: "verde" },
  compra_local: { nome: "Compra da farmácia", tom: "laranja" },
  ajuste: { nome: "Ajuste de saldo", tom: "neutro" },
};

// ---- dados base (materiais, categorias, fornecedores, farmácias) -------------------------------
function useBase() {
  const [base, setBase] = useState(null);
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  const carregar = useCallback(async () => {
    try { setBase(await rpc("mat_dados_base")); setErro(""); } catch (e) { tratar(e); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { carregar(); }, [carregar]);
  const mapas = useMemo(() => {
    if (!base) return null;
    const por = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
    return { mat: por(base.materiais), cat: por(base.categorias), forn: por(base.fornecedores), farm: por(base.farmacias) };
  }, [base]);
  return { base, mapas, erro, carregar };
}

// ---- análise (previsão, sugestões, alertas) ------------------------------------------------------
function useAnalise(base) {
  const [r, setR] = useState(null);
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  const carregar = useCallback(async () => {
    try { setR(analisar(await rpc("mat_dados_consumo", { p_dias: 400 }), base)); setErro(""); } catch (e) { tratar(e); }
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { carregar(); }, [carregar]);
  return { analise: r, erroAnalise: erro, recarregarAnalise: carregar };
}

const PORTES = [["pequena", "Pequena"], ["media", "Média"], ["grande", "Grande"]];
const MOVIMENTOS = [["baixo", "Baixo"], ["medio", "Médio"], ["alto", "Alto"]];
const nomePorte = (v) => PORTES.find((p) => p[0] === v)?.[1];
const nomeMov = (v) => MOVIMENTOS.find((p) => p[0] === v)?.[1];

export default function Materiais({ pagina, irPara, params }) {
  const b = useBase();
  if (b.erro) return <Aviso>{b.erro}</Aviso>;
  if (!b.base) return <Carregando />;
  const props = { ...b, irPara, params };
  switch (pagina) {
    case "mat-painel": return <PainelMateriais {...props} />;
    case "mat-reposicao": return <Reposicao {...props} />;
    case "mat-alertas": return <Alertas {...props} farmaciaInicial={params?.farmacia} />;
    case "mat-previsao": return <PrevisaoMateriais {...props} farmaciaInicial={params?.farmacia} />;
    case "mat-materiais": return <ListaMateriais {...props} />;
    case "mat-entradas": return <Movimentos {...props} modo="entradas" />;
    case "mat-distribuicao": return <Movimentos {...props} modo="distribuicao" />;
    case "mat-farmacias": return <PorFarmacia {...props} farmaciaInicial={params?.farmacia} />;
    default: return null;
  }
}

// =================================================================================================
// PAINEL
// =================================================================================================
const PERIODOS = [
  ["mes", "Este mês"], ["mes_passado", "Mês passado"], ["90", "Últimos 90 dias"], ["ano", "Este ano"],
];
const intervalo = (p) => {
  const h = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (p === "mes_passado") return [iso(new Date(h.getFullYear(), h.getMonth() - 1, 1)), iso(new Date(h.getFullYear(), h.getMonth(), 0))];
  if (p === "90") return [iso(new Date(h.getTime() - 89 * 86400000)), iso(h)];
  if (p === "ano") return [iso(new Date(h.getFullYear(), 0, 1)), iso(h)];
  return [iso(new Date(h.getFullYear(), h.getMonth(), 1)), iso(h)];
};

function PainelMateriais({ base, mapas, irPara }) {
  const [periodo, setPeriodo] = useState("mes");
  const [farm, setFarm] = useState("");
  const [cat, setCat] = useState("");
  const [movs, setMovs] = useState(null);
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  const { analise } = useAnalise(base);
  useEffect(() => {
    const [de, ate] = intervalo(periodo);
    setMovs(null);
    rpc("mat_movimentos_listar", { p_filtros: { de, ate, farmacia_id: farm || undefined, incluir_estornados: false, limite: 1000 } })
      .then(setMovs).catch(tratar);
  }, [periodo, farm]); // eslint-disable-line react-hooks/exhaustive-deps

  // números do período (filtrados por farmácia e categoria)
  const d = useMemo(() => {
    if (!movs) return null;
    const r = { central: 0, locais: 0, enviado: 0, envios: 0, porFarm: {}, porMat: {}, porCat: {} };
    for (const m of movs) {
      let tot = 0;
      for (const i of m.itens) {
        const mm = mapas.mat[i.material_id];
        if (cat && mm?.categoria_id !== cat) continue;
        const v = Number(i.quantidade) * Number(i.custo_unitario);
        tot += v;
        if (m.tipo === "distribuicao" || m.tipo === "compra_local") {
          const pm = (r.porMat[i.material_id] ||= { material: i.material, unidade: i.unidade, quantidade: 0, custo: 0 });
          pm.quantidade += Number(i.quantidade); pm.custo += v;
          const cn = mapas.cat[mm?.categoria_id]?.nome || "Sem categoria";
          r.porCat[cn] = (r.porCat[cn] || 0) + v;
        }
      }
      if (!tot) continue;
      if (m.tipo === "entrada") r.central += tot;
      if (m.tipo === "compra_local") r.locais += tot;
      if (m.tipo === "distribuicao") { r.enviado += tot; r.envios += 1; }
      if (m.tipo === "distribuicao" || m.tipo === "compra_local") {
        const pf = (r.porFarm[m.farmacia_id] ||= { farmacia_id: m.farmacia_id, farmacia: m.farmacia, custo: 0, vezes: 0 });
        pf.custo += tot; pf.vezes += 1;
      }
    }
    r.porFarm = Object.values(r.porFarm).sort((a, b) => b.custo - a.custo);
    r.porMat = Object.values(r.porMat).sort((a, b) => b.custo - a.custo).slice(0, 10);
    r.porCat = Object.entries(r.porCat).sort((a, b) => b[1] - a[1]);
    return r;
  }, [movs, cat, mapas]);

  const maxFarm = Math.max(1, ...(d?.porFarm || []).map((f) => f.custo));
  const totalCat = (d?.porCat || []).reduce((s, [, v]) => s + v, 0) || 1;
  const nPedidos = analise ? analise.envios.reduce((s, e) => s + e.pedidos.length, 0) : null;
  const nSugeridas = analise ? analise.envios.filter((e) => e.sugeridos.length).length : null;
  const nAlertas = analise ? analise.alertas.filter((a) => !a.verificado).length : null;
  const nComprar = analise ? analise.compras.filter((c) => c.comprar > 0).length : null;

  return (
    <div>
      <Titulo titulo="Controle de materiais" subtitulo="O que precisa da sua atenção hoje e quanto a rede está gastando com materiais." />
      <Aviso>{erro}</Aviso>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))", gap: 12, marginBottom: 22 }}>
        <Acao icone="pedidos" titulo="Pedidos das farmácias" valor={nPedidos} detalhe="aguardando a central" destaque={nPedidos > 0} onClick={() => irPara("mat-reposicao")} />
        <Acao icone="envio" titulo="Envios sugeridos" valor={nSugeridas} detalhe="farmácias perto de acabar algo" destaque={nSugeridas > 0} onClick={() => irPara("mat-reposicao")} />
        <Acao icone="alerta" titulo="Alertas de consumo" valor={nAlertas} detalhe="para conferir" destaque={nAlertas > 0} tom="laranja" onClick={() => irPara("mat-alertas")} />
        <Acao icone="compra" titulo="Comprar para a central" valor={nComprar} detalhe="materiais que vão faltar" destaque={nComprar > 0} onClick={() => irPara("mat-reposicao", { aba: "compras" })} />
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 12 }}>
        <Campo rotulo="Período">
          <select value={periodo} onChange={(e) => setPeriodo(e.target.value)} style={{ ...campoEstilo, width: 170 }}>
            {PERIODOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Farmácia">
          <select value={farm} onChange={(e) => setFarm(e.target.value)} style={{ ...campoEstilo, width: 210 }}>
            <option value="">Todas</option>
            {base.farmacias.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Categoria">
          <select value={cat} onChange={(e) => setCat(e.target.value)} style={{ ...campoEstilo, width: 190 }}>
            <option value="">Todas</option>
            {base.categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
      </div>

      {!d ? <Carregando /> : (
        <div style={{ display: "grid", gap: 14 }}>
          <Grade min={190}>
            <Indicador rotulo="Compras da central" valor={moeda(d.central)} detalhe="entradas registradas" />
            <Indicador rotulo="Compras pelas farmácias" valor={moeda(d.locais)} detalhe="sem passar pela central" />
            <Indicador rotulo="Enviado às farmácias" valor={moeda(d.enviado)} detalhe={`${d.envios} envio(s)`} />
            <Indicador rotulo="Gasto total das farmácias" valor={moeda(d.enviado + d.locais)} detalhe="envios + compras próprias" />
          </Grade>
          {movs.length >= 1000 ? <Aviso tom="alerta">Período com muitas movimentações: os números consideram as 1.000 mais recentes. Escolha um período menor.</Aviso> : null}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(380px, 100%), 1fr))", gap: 14 }}>
            <Cartao titulo="Gasto por farmácia" sem_padding>
              <Tabela linhas={d.porFarm} vazio="Nenhum envio no período." chave={(l) => l.farmacia_id}
                aoClicar={(l) => irPara("mat-farmacias", { farmacia: l.farmacia_id })}
                colunas={[
                  { titulo: "Farmácia", valor: (l) => l.farmacia || "—" },
                  { titulo: "", valor: (l) => <div style={{ width: 110, height: 6, background: T.fundo, borderRadius: 3 }}><div style={{ width: `${(100 * l.custo) / maxFarm}%`, height: 6, background: T.azul, borderRadius: 3 }} /></div> },
                  { titulo: "Vezes", direita: true, valor: (l) => l.vezes },
                  { titulo: "Custo", direita: true, valor: (l) => moeda(l.custo) },
                ]} />
            </Cartao>
            <Cartao titulo="Gasto por categoria" sem_padding>
              <Tabela linhas={d.porCat} vazio="Nada no período." chave={(l) => l[0]}
                colunas={[
                  { titulo: "Categoria", valor: (l) => l[0] },
                  { titulo: "Parte", direita: true, valor: (l) => `${Math.round((100 * l[1]) / totalCat)}%` },
                  { titulo: "Custo", direita: true, valor: (l) => moeda(l[1]) },
                ]} />
            </Cartao>
          </div>
          <Cartao titulo="Materiais que mais pesaram" sem_padding>
            <Tabela linhas={d.porMat} vazio="Nada no período." chave={(l) => l.material}
              colunas={[
                { titulo: "Material", valor: (l) => l.material },
                { titulo: "Quantidade", direita: true, valor: (l) => `${numero(l.quantidade)} ${l.unidade}` },
                { titulo: "Custo", direita: true, valor: (l) => moeda(l.custo) },
              ]} />
          </Cartao>
        </div>
      )}
    </div>
  );
}

function Acao({ icone, titulo, valor, detalhe, destaque, tom, onClick }) {
  const cor = tom === "laranja" ? T.laranja : T.azul;
  const fundo = tom === "laranja" ? T.laranjaFundo : T.azulFundo;
  return (
    <button type="button" onClick={onClick} className="plat-card-modulo" style={{
      textAlign: "left", fontFamily: "inherit", cursor: "pointer", background: T.branco, borderRadius: 12, padding: 16,
      border: `1px solid ${destaque ? cor : T.linha}`, display: "flex", gap: 12, alignItems: "center", transition: "border-color .15s, transform .15s",
    }}>
      <span style={{ width: 40, height: 40, borderRadius: 10, flexShrink: 0, display: "grid", placeItems: "center", background: destaque ? cor : fundo, color: destaque ? T.branco : cor }}>
        <Icone nome={icone} tamanho={20} />
      </span>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: T.textoSec }}>{titulo}</span>
        <span style={{ display: "block", fontSize: 22, fontWeight: 800, color: T.texto, lineHeight: 1.2 }}>{valor == null ? "…" : valor}</span>
        <span style={{ display: "block", fontSize: 11.5, color: T.textoTer }}>{detalhe}</span>
      </span>
      <Icone nome="seta" tamanho={16} cor={T.textoTer} />
    </button>
  );
}

// =================================================================================================
// REPOSIÇÃO: pedidos das farmácias + envios sugeridos + compra da central
// =================================================================================================
function Reposicao({ base, mapas, carregar, irPara, params }) {
  const podeEditar = temPermissao("materiais", "editar");
  const { analise, erroAnalise, recarregarAnalise } = useAnalise(base);
  const [aba, setAba] = useState(params?.aba || "envios");
  const [form, setForm] = useState(null);
  const [recusar, setRecusar] = useState(null);
  const [ok, setOk] = useState("");
  const aposSalvar = () => { setForm(null); setRecusar(null); setOk("Registrado."); carregar(); recarregarAnalise(); };

  if (erroAnalise) return <Aviso>{erroAnalise}</Aviso>;
  if (!analise) return <Carregando texto="Calculando o ritmo de consumo das farmácias…" />;
  const nCompras = analise.compras.filter((c) => c.comprar > 0).length;

  const abrirEnvio = (e, pedido) => {
    const itens = pedido
      ? pedido.itens.map((i) => ({ material_id: i.material_id, quantidade: i.quantidade }))
      : e.sugeridos.map((s) => ({ material_id: s.material_id, quantidade: s.quantidade }));
    // junta os sugeridos que não estão no pedido (dá pra tirar no formulário)
    if (pedido) for (const s of e.sugeridos) if (!itens.some((i) => i.material_id === s.material_id)) itens.push({ material_id: s.material_id, quantidade: s.quantidade, sugerido: true });
    setForm({ tipo: "distribuicao", farmacia_id: e.farmacia_id, itens, solicitacao: pedido || null });
  };

  return (
    <div>
      <Titulo titulo="Reposição" subtitulo="Pedidos das farmácias, o que está perto de acabar em cada uma e o que a central precisa comprar." />
      <div role="tablist" style={{ display: "flex", gap: 18, borderBottom: `1px solid ${T.linha}`, marginBottom: 16 }}>
        {[["envios", `Enviar para as farmácias (${analise.envios.length})`], ["compras", `Comprar para a central (${nCompras})`]].map(([id, l]) => (
          <button key={id} type="button" role="tab" aria-selected={aba === id} onClick={() => setAba(id)} style={abaEstilo(aba === id)}>{l}</button>
        ))}
      </div>
      <div style={{ marginBottom: 12 }}><Aviso tom="ok">{ok}</Aviso></div>

      {aba === "envios" ? (
        <div style={{ display: "grid", gap: 12 }}>
          {!analise.envios.length ? (
            <Cartao><p style={{ margin: 0, color: T.textoSec, fontSize: 13.5 }}>Nenhum pedido aguardando e nenhuma farmácia perto de acabar algum material. As sugestões aparecem quando um material tem pelo menos 3 reposições registradas.</p></Cartao>
          ) : analise.envios.map((e) => (
            <div key={e.farmacia_id} style={{ background: T.branco, border: `1px solid ${e.pedidos.length ? T.azul : T.linha}`, borderRadius: 12, padding: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                <span style={{ fontSize: 15, fontWeight: 700 }}>{e.farmacia}</span>
                {e.pedidos.length ? <Etiqueta tom="azul">{e.pedidos.length === 1 ? "Fez um pedido" : `${e.pedidos.length} pedidos`}</Etiqueta> : null}
                {e.sugeridos.length ? <Etiqueta tom="laranja">{e.sugeridos.length} perto de acabar</Etiqueta> : null}
                <button type="button" onClick={() => irPara("mat-farmacias", { farmacia: e.farmacia_id })} style={{ marginLeft: "auto", background: "none", border: "none", color: T.azul, fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>Ver histórico</button>
              </div>
              {e.pedidos.map((p) => (
                <div key={p.id} style={{ background: T.azulFundo, borderRadius: 8, padding: "10px 12px", marginBottom: 8 }}>
                  <div style={{ fontSize: 12.5, color: T.textoSec, marginBottom: 6 }}>Pedido feito em {dataHora(p.criado_em)}{p.observacao ? ` · "${p.observacao}"` : ""}</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", fontSize: 13.5 }}>
                    {p.itens.map((i) => <span key={i.material_id}><b>{numero(i.quantidade)}</b> {mapas.mat[i.material_id]?.unidade} · {mapas.mat[i.material_id]?.nome}</span>)}
                  </div>
                  {podeEditar ? (
                    <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                      <Botao pequeno tipo="primario" icone="envio" onClick={() => abrirEnvio(e, p)}>Conferir e enviar</Botao>
                      <Botao pequeno tipo="fantasma" onClick={() => setRecusar(p)}>Não atender</Botao>
                    </div>
                  ) : null}
                </div>
              ))}
              {(() => {
                const pedidosMat = new Set(e.pedidos.flatMap((p) => p.itens.map((i) => i.material_id)));
                const extras = e.sugeridos.filter((s) => !pedidosMat.has(s.material_id));
                return extras.length ? (
                <>
                  {e.pedidos.length ? <div style={{ fontSize: 12, fontWeight: 700, color: T.textoSec, margin: "10px 0 4px" }}>Também perto de acabar</div> : null}
                  <div style={{ display: "grid", gap: 6 }}>
                    {extras.map((s) => (
                      <div key={s.material_id} style={{ display: "flex", gap: 10, alignItems: "baseline", fontSize: 13.5, flexWrap: "wrap" }}>
                        <span style={{ minWidth: 0 }}><b>{numero(s.quantidade)}</b> {mapas.mat[s.material_id]?.unidade} · {mapas.mat[s.material_id]?.nome}</span>
                        <span style={{ fontSize: 12.5, color: s.faltam < 0 ? T.laranja : T.textoSec }}>{s.motivo}</span>
                      </div>
                    ))}
                  </div>
                  {podeEditar && !e.pedidos.length ? (
                    <div style={{ marginTop: 12 }}><Botao pequeno tipo="primario" icone="envio" onClick={() => abrirEnvio(e, null)}>Conferir e enviar sugestão</Botao></div>
                  ) : null}
                </>
                ) : null;
              })()}
            </div>
          ))}
          <p style={{ fontSize: 12.5, color: T.textoTer, margin: 0 }}>A quantidade sugerida é a que a farmácia costuma receber. Você confere e ajusta antes de registrar o envio.</p>
        </div>
      ) : (
        <Cartao sem_padding>
          <Tabela linhas={analise.compras} chave={(l) => l.material_id} vazio="Nenhum material deve faltar na central nos próximos 30 dias."
            colunas={[
              { titulo: "Material", valor: (l) => <span style={{ fontWeight: 600 }}>{mapas.mat[l.material_id]?.nome}</span> },
              { titulo: "Saldo na central", direita: true, valor: (l) => `${numero(l.saldo)} ${mapas.mat[l.material_id]?.unidade}` },
              { titulo: "Dura mais", direita: true, valor: (l) => (l.dias_estoque == null ? "—" : <span style={{ color: l.dias_estoque <= 7 ? T.vermelho : l.dias_estoque <= 15 ? T.laranja : T.texto, fontWeight: 600 }}>{l.dias_estoque} dia(s)</span>) },
              { titulo: "Saída prevista (30 dias)", direita: true, valor: (l) => (l.sem_ritmo ? "sem histórico" : numero(Math.round(l.demanda_30))) },
              { titulo: "Comprar", direita: true, valor: (l) => (l.comprar ? <b>{numero(l.comprar)}</b> : "—") },
              { titulo: "Custo estimado", direita: true, valor: (l) => (l.comprar ? moeda(l.custo_estimado) : "—") },
            ]} />
          <div style={{ padding: "10px 16px", fontSize: 12.5, color: T.textoTer, borderTop: `1px solid ${T.linha}` }}>
            Conta: saída prevista para 30 dias (pelo ritmo das farmácias) + estoque mínimo − saldo atual. Ao comprar, registre em Entradas.
            {podeEditar ? <> <button type="button" onClick={() => irPara("mat-entradas")} style={{ background: "none", border: "none", padding: 0, color: T.azul, fontWeight: 600, cursor: "pointer", fontFamily: "inherit", fontSize: 12.5 }}>Abrir Entradas</button></> : null}
          </div>
        </Cartao>
      )}
      {form ? <FormMovimento inicial={form} base={base} mapas={mapas} aoFechar={() => setForm(null)} aoSalvar={aposSalvar} /> : null}
      {recusar ? <RecusarPedido pedido={recusar} aoFechar={() => setRecusar(null)} aoSalvar={aposSalvar} /> : null}
    </div>
  );
}

const abaEstilo = (sel) => ({
  background: "none", border: "none", padding: "8px 0", marginBottom: -1, cursor: "pointer", fontFamily: "inherit", fontSize: 13.5,
  fontWeight: sel ? 700 : 500, color: sel ? T.azul : T.textoSec, borderBottom: `2px solid ${sel ? T.azul : "transparent"}`,
});

function RecusarPedido({ pedido, aoFechar, aoSalvar }) {
  const [txt, setTxt] = useState("");
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  const salvar = async () => { try { await rpc("mat_solicitacao_recusar", { p_id: pedido.id, p_resposta: txt }); aoSalvar(); } catch (e) { tratar(e); } };
  return (
    <Janela titulo="Não atender o pedido" aoFechar={aoFechar} largura={480}
      rodape={<><Botao onClick={aoFechar}>Voltar</Botao><Botao tipo="perigo" onClick={salvar} desativado={!txt.trim()}>Confirmar</Botao></>}>
      <Campo rotulo="Explique para a farmácia" ajuda="A farmácia vê esta mensagem em Meus pedidos.">
        <input value={txt} onChange={(e) => setTxt(e.target.value)} autoFocus placeholder="Ex.: ainda tem estoque, enviado semana passada" style={campoEstilo} />
      </Campo>
      <div style={{ marginTop: 12 }}><Aviso>{erro}</Aviso></div>
    </Janela>
  );
}

// =================================================================================================
// ALERTAS DE CONSUMO
// =================================================================================================
const TIPO_ALERTA = { proprio: "Acima do normal da farmácia", parecidos: "Acima das farmácias parecidas", antecipada: "Reposição antes do esperado" };

function Alertas({ base, mapas, irPara, farmaciaInicial }) {
  const podeEditar = temPermissao("materiais", "editar");
  const { analise, erroAnalise, recarregarAnalise } = useAnalise(base);
  const [ver, setVer] = useState("abertos");
  const [farm, setFarm] = useState(farmaciaInicial || "");
  const [verificar, setVerificar] = useState(null);
  if (erroAnalise) return <Aviso>{erroAnalise}</Aviso>;
  if (!analise) return <Carregando texto="Analisando o consumo…" />;
  const lista = analise.alertas.filter((a) => (ver === "abertos" ? !a.verificado : !!a.verificado) && (!farm || a.farmacia_id === farm));
  const abertos = analise.alertas.filter((a) => !a.verificado).length;
  return (
    <div>
      <Titulo titulo="Alertas de consumo" subtitulo="Consumo fora do padrão, sempre com a explicação da conta. Não é acusação: serve para conferir com a farmácia." />
      {analise.semPerfil.length ? (
        <div style={{ marginBottom: 12 }}>
          <Aviso tom="alerta">{analise.semPerfil.length} farmácia(s) sem porte cadastrado ({analise.semPerfil.slice(0, 4).map((f) => f.nome).join(", ")}{analise.semPerfil.length > 4 ? "…" : ""}). Sem isso, elas só são comparadas com o próprio histórico. Cadastre em Configurações › Perfil das farmácias.</Aviso>
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 14 }}>
        <div role="tablist" style={{ display: "inline-flex", border: `1px solid ${T.linhaForte}`, borderRadius: 8, overflow: "hidden" }}>
          {[["abertos", `Para conferir (${abertos})`], ["verificados", "Já verificados"]].map(([v, l]) => (
            <button key={v} type="button" onClick={() => setVer(v)} aria-pressed={ver === v} style={{ height: 34, padding: "0 14px", border: "none", fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer", background: ver === v ? T.azul : T.branco, color: ver === v ? T.branco : T.textoSec }}>{l}</button>
          ))}
        </div>
        <select value={farm} onChange={(e) => setFarm(e.target.value)} aria-label="Farmácia" style={{ ...campoEstilo, width: 220 }}>
          <option value="">Todas as farmácias</option>
          {base.farmacias.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
        </select>
      </div>
      <div style={{ display: "grid", gap: 10 }}>
        {!lista.length ? <Cartao><p style={{ margin: 0, color: T.textoSec, fontSize: 13.5 }}>{ver === "abertos" ? "Nenhum consumo fora do padrão para conferir." : "Nenhum alerta verificado nos últimos meses."}</p></Cartao> : null}
        {lista.map((a) => (
          <div key={a.chave} style={{ background: T.branco, border: `1px solid ${T.linha}`, borderLeft: `3px solid ${a.verificado ? T.linhaForte : a.gravidade === "atencao" ? T.laranja : T.amarelo}`, borderRadius: 10, padding: "14px 16px" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <Etiqueta tom={a.verificado ? "neutro" : a.gravidade === "atencao" ? "laranja" : "neutro"}>{a.verificado ? "Verificado" : a.gravidade === "atencao" ? "Atenção" : "Observar"}</Etiqueta>
              <span style={{ fontSize: 12, color: T.textoSec }}>{TIPO_ALERTA[a.tipo]}</span>
              <button type="button" onClick={() => irPara("mat-farmacias", { farmacia: a.farmacia_id })} style={{ marginLeft: "auto", background: "none", border: "none", color: T.azul, fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{mapas.farm[a.farmacia_id]?.nome}</button>
            </div>
            <div style={{ fontSize: 14.5, fontWeight: 700, marginTop: 8 }}>{a.titulo}</div>
            <div style={{ fontSize: 13.5, color: T.textoSec, marginTop: 4, lineHeight: 1.5 }}>{a.explicacao}</div>
            {a.verificado ? (
              <div style={{ fontSize: 12.5, color: T.textoSec, marginTop: 8, background: T.fundo, borderRadius: 8, padding: "8px 10px" }}>
                Verificado por {a.verificado.verificado_por} em {dataHora(a.verificado.verificado_em)}{a.verificado.nota ? `: ${a.verificado.nota}` : ""}
              </div>
            ) : (
              <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, color: T.textoTer, flex: 1, minWidth: 200 }}>Pode ter explicação simples: mais movimento, troca de equipe, perda ou estoque guardado.</span>
                {podeEditar ? <Botao pequeno icone="lapis" onClick={() => setVerificar(a)}>Marcar como verificado</Botao> : null}
              </div>
            )}
          </div>
        ))}
      </div>
      {verificar ? <VerificarAlerta alerta={verificar} aoFechar={() => setVerificar(null)} aoSalvar={() => { setVerificar(null); recarregarAnalise(); }} /> : null}
    </div>
  );
}

function VerificarAlerta({ alerta, aoFechar, aoSalvar }) {
  const [nota, setNota] = useState("");
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  const salvar = async () => {
    try { await rpc("mat_alerta_verificar", { p_chave: alerta.chave, p_farmacia_id: alerta.farmacia_id, p_nota: nota }); aoSalvar(); } catch (e) { tratar(e); }
  };
  return (
    <Janela titulo="Marcar como verificado" aoFechar={aoFechar} largura={500}
      rodape={<><Botao onClick={aoFechar}>Cancelar</Botao><Botao tipo="primario" onClick={salvar}>Salvar</Botao></>}>
      <p style={{ margin: "0 0 12px", fontSize: 13.5, color: T.textoSec }}>{alerta.titulo}</p>
      <Campo rotulo="O que foi visto (opcional)">
        <input value={nota} onChange={(e) => setNota(e.target.value)} autoFocus placeholder="Ex.: loja reformada, limpeza extra no mês" style={campoEstilo} />
      </Campo>
      <div style={{ marginTop: 12 }}><Aviso>{erro}</Aviso></div>
    </Janela>
  );
}

// =================================================================================================
// PREVISÃO DE REPOSIÇÃO
// =================================================================================================
const STATUS_PREV = {
  passou: { nome: "Já deve ter acabado", tom: "laranja" },
  em_breve: { nome: "Acaba em breve", tom: "azul" },
  ok: { nome: "Em dia", tom: "verde" },
};

function TabelaPrevisao({ linhas, mapas, mostrarFarmacia }) {
  return (
    <Tabela linhas={linhas} chave={(l) => `${l.farmacia_id}|${l.material_id}`} vazio="Nenhuma reposição registrada."
      colunas={[
        ...(mostrarFarmacia ? [{ titulo: "Farmácia", valor: (l) => <span style={{ fontWeight: 600 }}>{mapas.farm[l.farmacia_id]?.nome}</span> }] : []),
        { titulo: "Material", valor: (l) => mapas.mat[l.material_id]?.nome },
        { titulo: "Última reposição", valor: (l) => `${dataBR(l.ultima)} · ${numero(l.qtd_ultima)} ${mapas.mat[l.material_id]?.unidade}` },
        { titulo: "Costuma durar", direita: true, valor: (l) => (l.disponivel ? `${Math.round(l.intervalo_medio)} dias` : "—") },
        { titulo: "Próxima prevista", valor: (l) => (l.disponivel ? dataBR(l.proxima) : <span style={{ color: T.textoTer }} title={l.motivo}>Previsão indisponível</span>) },
        { titulo: "", valor: (l) => (l.disponivel ? <Etiqueta tom={STATUS_PREV[l.status].tom}>{STATUS_PREV[l.status].nome}</Etiqueta> : <span style={{ fontSize: 12, color: T.textoTer }}>{l.reposicoes} de 3 reposições</span>) },
      ]} />
  );
}

function PrevisaoMateriais({ base, mapas, farmaciaInicial }) {
  const { analise, erroAnalise } = useAnalise(base);
  const [farm, setFarm] = useState(farmaciaInicial || "");
  const [status, setStatus] = useState("");
  if (erroAnalise) return <Aviso>{erroAnalise}</Aviso>;
  if (!analise) return <Carregando texto="Calculando previsões…" />;
  const ordem = { passou: 0, em_breve: 1, ok: 2 };
  const lista = analise.previsoes
    .filter((p) => (!farm || p.farmacia_id === farm) && (!status || (status === "indisponivel" ? !p.disponivel : p.status === status)))
    .sort((a, b) => (a.disponivel ? ordem[a.status] : 3) - (b.disponivel ? ordem[b.status] : 3) || (a.proxima || "").localeCompare(b.proxima || ""));
  return (
    <div>
      <Titulo titulo="Previsão de reposição" subtitulo="Quando cada farmácia deve precisar de cada material de novo, pelo ritmo das últimas reposições." />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <select value={farm} onChange={(e) => setFarm(e.target.value)} aria-label="Farmácia" style={{ ...campoEstilo, width: 220 }}>
          <option value="">Todas as farmácias</option>
          {base.farmacias.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação" style={{ ...campoEstilo, width: 210 }}>
          <option value="">Todas as situações</option>
          <option value="passou">Já deve ter acabado</option>
          <option value="em_breve">Acaba em breve (7 dias)</option>
          <option value="ok">Em dia</option>
          <option value="indisponivel">Previsão indisponível</option>
        </select>
      </div>
      <Cartao sem_padding><TabelaPrevisao linhas={lista} mapas={mapas} mostrarFarmacia={!farm} /></Cartao>
      <p style={{ fontSize: 12.5, color: T.textoTer, marginTop: 10 }}>
        A previsão usa as últimas reposições de cada material na farmácia. Com menos de 3 reposições registradas, ela fica indisponível em vez de chutar uma data.
      </p>
    </div>
  );
}

// =================================================================================================
// MATERIAIS (cadastro)
// =================================================================================================
function ListaMateriais({ base, mapas, carregar }) {
  const podeEditar = temPermissao("materiais", "editar");
  const [busca, setBusca] = useState("");
  const [cat, setCat] = useState("");
  const [inativos, setInativos] = useState(false);
  const [editando, setEditando] = useState(null);
  const [ficha, setFicha] = useState(null);

  const lista = base.materiais.filter((m) => (inativos || m.ativo) && (!cat || m.categoria_id === cat)
    && (!busca || m.nome.toLowerCase().includes(busca.toLowerCase())));

  return (
    <div>
      <Titulo titulo="Materiais" subtitulo={`${base.materiais.filter((m) => m.ativo).length} materiais ativos`}
        acoes={podeEditar ? <Botao tipo="primario" icone="mais" onClick={() => setEditando({})}>Novo material</Botao> : null} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 340 }}>
          <span style={{ position: "absolute", left: 10, top: 9, color: T.textoTer }}><Icone nome="lupa" tamanho={16} /></span>
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar material" aria-label="Buscar material" style={{ ...campoEstilo, paddingLeft: 34 }} />
        </div>
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria" style={{ ...campoEstilo, width: 190 }}>
          <option value="">Todas as categorias</option>
          {base.categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.textoSec }}>
          <input type="checkbox" checked={inativos} onChange={(e) => setInativos(e.target.checked)} /> Mostrar inativos
        </label>
      </div>
      <Cartao sem_padding>
        <Tabela linhas={lista} aoClicar={(m) => setFicha(m)} vazio={base.materiais.length ? "Nenhum material com esse filtro." : "Cadastre o primeiro material."}
          colunas={[
            { titulo: "Material", valor: (m) => <span style={{ fontWeight: 600 }}>{m.nome}</span> },
            { titulo: "Categoria", valor: (m) => mapas.cat[m.categoria_id]?.nome || "—" },
            { titulo: "Unidade", valor: (m) => m.unidade },
            { titulo: "Custo unitário", direita: true, valor: (m) => moeda(m.custo_unitario) },
            { titulo: "Fornecedor", valor: (m) => mapas.forn[m.fornecedor_id]?.nome || "—" },
            { titulo: "Saldo na central", direita: true, valor: (m) => (m.estoque_central == null ? <span style={{ color: T.textoTer }}>sem estoque central</span>
              : <span style={{ color: m.estoque_minimo != null && m.estoque_central <= m.estoque_minimo ? T.laranja : T.texto, fontWeight: 600 }}>{numero(m.estoque_central)}</span>) },
            { titulo: "Status", valor: (m) => (m.ativo ? <Etiqueta tom="verde">Ativo</Etiqueta> : <Etiqueta>Inativo</Etiqueta>) },
          ]} />
      </Cartao>
      {editando ? <FormMaterial inicial={editando} base={base} aoFechar={() => setEditando(null)} aoSalvar={() => { setEditando(null); carregar(); }} /> : null}
      {ficha ? <FichaMaterial material={ficha} mapas={mapas} podeEditar={podeEditar} aoFechar={() => setFicha(null)} aoEditar={() => { setEditando(ficha); setFicha(null); }} /> : null}
    </div>
  );
}

function FormMaterial({ inicial, base, aoFechar, aoSalvar }) {
  const [f, setF] = useState({
    nome: "", categoria_id: "", unidade: "unidade", custo_unitario: "", fornecedor_id: "", controla_estoque: true, estoque_minimo: "", ativo: true,
    ...inicial, custo_unitario: inicial.custo_unitario ?? "", estoque_minimo: inicial.estoque_minimo ?? "",
  });
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const tratar = useTratarErro(setErro);
  const m = (k) => (e) => setF((o) => ({ ...o, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const salvar = async () => {
    setSalvando(true); setErro("");
    try {
      await rpc("mat_material_salvar", { p_dados: { ...f, custo_unitario: f.custo_unitario === "" ? 0 : Number(String(f.custo_unitario).replace(",", ".")),
        estoque_minimo: f.estoque_minimo === "" ? "" : Number(String(f.estoque_minimo).replace(",", ".")) } });
      aoSalvar();
    } catch (e) { tratar(e); }
    setSalvando(false);
  };
  return (
    <Janela titulo={inicial.id ? "Editar material" : "Novo material"} aoFechar={aoFechar}
      rodape={<><Botao onClick={aoFechar}>Cancelar</Botao><Botao tipo="primario" onClick={salvar} desativado={salvando || !f.nome.trim()}>{salvando ? "Salvando…" : "Salvar"}</Botao></>}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))", gap: 12 }}>
        <Campo rotulo="Nome" largura="1 / -1"><input value={f.nome} onChange={m("nome")} autoFocus placeholder="Ex.: Detergente 500 ml" style={campoEstilo} /></Campo>
        <Campo rotulo="Categoria">
          <select value={f.categoria_id || ""} onChange={m("categoria_id")} style={campoEstilo}>
            <option value="">Sem categoria</option>
            {base.categorias.filter((c) => c.ativa || c.id === f.categoria_id).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Unidade de medida" ajuda="Ex.: unidade, frasco, galão, pacote, caixa">
          <input value={f.unidade} onChange={m("unidade")} list="mat-unidades" style={campoEstilo} />
          <datalist id="mat-unidades">{["unidade", "frasco", "galão", "pacote", "caixa", "rolo", "litro", "resma", "fardo"].map((u) => <option key={u} value={u} />)}</datalist>
        </Campo>
        <Campo rotulo="Custo unitário (R$)" ajuda="Atualiza sozinho a cada entrada registrada"><input value={f.custo_unitario} onChange={m("custo_unitario")} inputMode="decimal" placeholder="0,00" style={campoEstilo} /></Campo>
        <Campo rotulo="Fornecedor principal">
          <select value={f.fornecedor_id || ""} onChange={m("fornecedor_id")} style={campoEstilo}>
            <option value="">Nenhum</option>
            {base.fornecedores.filter((x) => x.ativo || x.id === f.fornecedor_id).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Estoque mínimo na central" ajuda="Avisa quando o saldo chegar nesse número"><input value={f.estoque_minimo} onChange={m("estoque_minimo")} inputMode="decimal" disabled={!f.controla_estoque} style={campoEstilo} /></Campo>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, gridColumn: "1 / -1" }}>
          <input type="checkbox" checked={f.controla_estoque} onChange={m("controla_estoque")} /> Tem estoque na central (sai do saldo quando é enviado)
        </label>
        {inicial.id ? (
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, gridColumn: "1 / -1" }}>
            <input type="checkbox" checked={f.ativo} onChange={m("ativo")} /> Material ativo
          </label>
        ) : null}
      </div>
      <div style={{ marginTop: 12 }}><Aviso>{erro}</Aviso></div>
    </Janela>
  );
}

function FichaMaterial({ material, mapas, podeEditar, aoFechar, aoEditar }) {
  const [precos, setPrecos] = useState(null);
  const [movs, setMovs] = useState(null);
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  useEffect(() => {
    Promise.all([rpc("mat_precos_material", { p_material_id: material.id }), rpc("mat_movimentos_listar", { p_filtros: { material_id: material.id, limite: 30 } })])
      .then(([p, m]) => { setPrecos(p); setMovs(m); }).catch(tratar);
  }, [material.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const variacao = precos && precos.length >= 2 ? ((precos[0].custo_unitario - precos[1].custo_unitario) / precos[1].custo_unitario) * 100 : null;
  return (
    <Janela titulo={material.nome} aoFechar={aoFechar} largura={760}
      rodape={podeEditar ? <Botao icone="lapis" onClick={aoEditar}>Editar cadastro</Botao> : null}>
      <Grade min={150}>
        <Indicador rotulo="Custo atual" valor={moeda(material.custo_unitario)} detalhe={variacao == null ? "por " + material.unidade : `${variacao > 0 ? "+" : ""}${variacao.toFixed(1)}% na última compra`} tom={variacao > 0 ? "alerta" : undefined} />
        <Indicador rotulo="Saldo na central" valor={material.estoque_central == null ? "—" : numero(material.estoque_central)} detalhe={material.estoque_central == null ? "sem estoque central" : material.unidade} />
        <Indicador rotulo="Categoria" valor={<span style={{ fontSize: 16 }}>{mapas.cat[material.categoria_id]?.nome || "—"}</span>} detalhe={mapas.forn[material.fornecedor_id]?.nome || "sem fornecedor"} />
      </Grade>
      <Aviso>{erro}</Aviso>
      <h3 style={{ fontSize: 13.5, margin: "18px 0 8px" }}>Histórico de preços de compra</h3>
      {!precos ? <Carregando /> : (
        <div style={{ border: `1px solid ${T.linha}`, borderRadius: 8 }}>
          <Tabela linhas={precos} vazio="Nenhuma compra registrada ainda." chave={(l, i) => i}
            colunas={[
              { titulo: "Data", valor: (l) => dataBR(l.data) },
              { titulo: "Onde", valor: (l) => (l.tipo === "entrada" ? "Central" : l.farmacia) },
              { titulo: "Fornecedor", valor: (l) => l.fornecedor || "—" },
              { titulo: "Qtd.", direita: true, valor: (l) => numero(l.quantidade) },
              { titulo: "Preço unit.", direita: true, valor: (l) => moeda(l.custo_unitario) },
            ]} />
        </div>
      )}
      <h3 style={{ fontSize: 13.5, margin: "18px 0 8px" }}>Movimentações</h3>
      {!movs ? <Carregando /> : (
        <div style={{ border: `1px solid ${T.linha}`, borderRadius: 8 }}>
          <Tabela linhas={movs} vazio="Nenhuma movimentação ainda."
            colunas={[
              { titulo: "Data", valor: (l) => dataBR(l.data) },
              { titulo: "Tipo", valor: (l) => <><Etiqueta tom={TIPOS[l.tipo].tom}>{TIPOS[l.tipo].nome}</Etiqueta>{l.estornado ? <> <Etiqueta tom="vermelho">Corrigida</Etiqueta></> : null}</> },
              { titulo: "Farmácia", valor: (l) => l.farmacia || "—" },
              { titulo: "Qtd.", direita: true, valor: (l) => numero(l.itens.find((i) => i.material_id === material.id)?.quantidade) },
            ]} />
        </div>
      )}
    </Janela>
  );
}

// =================================================================================================
// MOVIMENTAÇÕES (entradas e distribuição)
// =================================================================================================
function Movimentos({ modo, base, mapas, carregar, irPara }) {
  const podeEditar = temPermissao("materiais", "editar");
  const ehEntrada = modo === "entradas";
  const [filtro, setFiltro] = useState({ de: "", ate: "", farmacia_id: "", tipo: ehEntrada ? "entrada" : "distribuicao,compra_local", estornados: false });
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState("");
  const [form, setForm] = useState(null);
  const [aberto, setAberto] = useState(null);
  const [estornar, setEstornar] = useState(null);
  const tratar = useTratarErro(setErro);

  const ler = useCallback(async () => {
    setErro("");
    try {
      setLista(await rpc("mat_movimentos_listar", { p_filtros: {
        tipo: filtro.tipo, de: filtro.de || undefined, ate: filtro.ate || undefined,
        farmacia_id: filtro.farmacia_id || undefined, incluir_estornados: filtro.estornados, limite: 300,
      } }));
    } catch (e) { tratar(e); }
  }, [filtro]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ler(); }, [ler]);

  const aposSalvar = () => { setForm(null); setEstornar(null); ler(); carregar(); };
  const total = (lista || []).filter((m) => !m.estornado).reduce((s, m) => s + Number(m.total), 0);

  return (
    <div>
      <Titulo
        titulo={ehEntrada ? "Entradas de materiais" : "Distribuição para as farmácias"}
        subtitulo={ehEntrada ? "Compras e chegadas de material na central. O preço pago fica no histórico." : "Envios da central e compras feitas pela própria farmácia."}
        acoes={podeEditar ? (ehEntrada
          ? <Botao tipo="primario" icone="mais" onClick={() => setForm({ tipo: "entrada" })}>Nova entrada</Botao>
          : <>
            <Botao icone="compra" onClick={() => setForm({ tipo: "compra_local" })}>Compra da farmácia</Botao>
            <Botao tipo="primario" icone="envio" onClick={() => setForm({ tipo: "distribuicao" })}>Novo envio</Botao>
          </>) : null} />

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 12 }}>
        {!ehEntrada ? (
          <>
            <Campo rotulo="Farmácia">
              <select value={filtro.farmacia_id} onChange={(e) => setFiltro((f) => ({ ...f, farmacia_id: e.target.value }))} style={{ ...campoEstilo, width: 210 }}>
                <option value="">Todas</option>
                {base.farmacias.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </select>
            </Campo>
            <Campo rotulo="Tipo">
              <select value={filtro.tipo} onChange={(e) => setFiltro((f) => ({ ...f, tipo: e.target.value }))} style={{ ...campoEstilo, width: 190 }}>
                <option value="distribuicao,compra_local">Envios e compras</option>
                <option value="distribuicao">Só envios da central</option>
                <option value="compra_local">Só compras da farmácia</option>
              </select>
            </Campo>
          </>
        ) : null}
        <Campo rotulo="De"><input type="date" value={filtro.de} onChange={(e) => setFiltro((f) => ({ ...f, de: e.target.value }))} style={{ ...campoEstilo, width: 150 }} /></Campo>
        <Campo rotulo="Até"><input type="date" value={filtro.ate} onChange={(e) => setFiltro((f) => ({ ...f, ate: e.target.value }))} style={{ ...campoEstilo, width: 150 }} /></Campo>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.textoSec, height: 36 }}>
          <input type="checkbox" checked={filtro.estornados} onChange={(e) => setFiltro((f) => ({ ...f, estornados: e.target.checked }))} /> Mostrar corrigidas
        </label>
        <div style={{ marginLeft: "auto", fontSize: 13, color: T.textoSec, height: 36, display: "flex", alignItems: "center" }}>
          Total: <b style={{ color: T.texto, marginLeft: 6 }}>{moeda(total)}</b>
        </div>
      </div>
      <Aviso>{erro}</Aviso>

      {!lista ? <Carregando /> : (
        <Cartao sem_padding>
          <Tabela linhas={lista} aoClicar={(m) => setAberto(aberto === m.id ? null : m.id)}
            vazio={ehEntrada ? "Nenhuma entrada registrada." : "Nenhum envio registrado."}
            colunas={[
              { titulo: "Data", valor: (m) => dataBR(m.data) },
              ...(!ehEntrada ? [
                { titulo: "Farmácia", valor: (m) => <span style={{ fontWeight: 600 }}>{m.farmacia}</span> },
                { titulo: "Tipo", valor: (m) => <Etiqueta tom={TIPOS[m.tipo].tom}>{TIPOS[m.tipo].nome}</Etiqueta> },
              ] : [{ titulo: "Fornecedor", valor: (m) => m.fornecedor || "—" }]),
              { titulo: "Materiais", quebra: true, valor: (m) => (aberto === m.id
                ? <div style={{ display: "grid", gap: 2 }}>{m.itens.map((i) => <span key={i.material_id}>{numero(i.quantidade)} {i.unidade} · {i.material} <span style={{ color: T.textoTer }}>({moeda(i.custo_unitario)})</span></span>)}</div>
                : <span style={{ color: T.textoSec }}>{m.itens.slice(0, 3).map((i) => `${numero(i.quantidade)} ${i.material}`).join(", ")}{m.itens.length > 3 ? ` e mais ${m.itens.length - 3}` : ""}</span>) },
              { titulo: "Responsável", valor: (m) => m.responsavel || m.criado_por },
              { titulo: "Total", direita: true, valor: (m) => <span style={{ textDecoration: m.estornado ? "line-through" : "none" }}>{moeda(m.total)}</span> },
              { titulo: "", direita: true, valor: (m) => (m.estornado
                ? <span title={`${m.motivo_estorno} — por ${m.estornado_por} em ${dataHora(m.estornado_em)}`}><Etiqueta tom="vermelho">Corrigida</Etiqueta></span>
                : podeEditar ? <span style={{ display: "inline-flex", gap: 4 }} onClick={(e) => e.stopPropagation()}>
                  <Botao pequeno tipo="fantasma" icone="lapis" titulo="Corrigir" onClick={() => setForm({ ...m, substitui: m.id })} />
                  <Botao pequeno tipo="fantasma" icone="desfazer" titulo="Estornar" onClick={() => setEstornar(m)} />
                </span> : null) },
            ]} />
        </Cartao>
      )}
      {form ? <FormMovimento inicial={form} base={base} mapas={mapas} aoFechar={() => setForm(null)} aoSalvar={aposSalvar} irPara={irPara} /> : null}
      {estornar ? <Estornar mov={estornar} aoFechar={() => setEstornar(null)} aoSalvar={aposSalvar} /> : null}
    </div>
  );
}

const linhaVazia = () => ({ chave: Math.random().toString(36).slice(2), material_id: "", quantidade: "", custo_unitario: "" });
const num = (v) => (v === "" || v == null ? NaN : Number(String(v).replace(",", ".")));

function FormMovimento({ inicial, base, mapas, aoFechar, aoSalvar }) {
  const celular = useCelular();
  const corrigindo = !!inicial.substitui;
  const pedido = inicial.solicitacao || null;
  const [tipo, setTipo] = useState(inicial.tipo);
  const [cab, setCab] = useState({
    farmacia_id: inicial.farmacia_id || "", data: inicial.data || hojeISO(), fornecedor_id: inicial.fornecedor_id || "",
    responsavel: inicial.responsavel || "", observacao: inicial.observacao || "", motivo_correcao: "",
  });
  const [itens, setItens] = useState(inicial.itens?.length
    ? inicial.itens.map((i) => ({ ...linhaVazia(), material_id: i.material_id, quantidade: String(i.quantidade), custo_unitario: i.custo_unitario == null ? "" : String(i.custo_unitario), sugerido: !!i.sugerido }))
    : [linhaVazia()]);
  const [erro, setErro] = useState("");
  const [semSaldo, setSemSaldo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const tratar = useTratarErro(setErro);
  const comCusto = tipo === "entrada" || tipo === "compra_local";
  const ativos = base.materiais.filter((m) => m.ativo || itens.some((i) => i.material_id === m.id));
  const porCategoria = useMemo(() => {
    const g = {};
    for (const m of ativos) (g[mapas.cat[m.categoria_id]?.nome || "Sem categoria"] ||= []).push(m);
    return Object.entries(g).sort(([a], [b]) => a.localeCompare(b));
  }, [ativos.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const mudarItem = (chave, campo, valor) => setItens((l) => l.map((i) => {
    if (i.chave !== chave) return i;
    const n = { ...i, [campo]: valor };
    if (campo === "material_id" && comCusto && i.custo_unitario === "") n.custo_unitario = String(mapas.mat[valor]?.custo_unitario ?? "");
    return n;
  }));
  const validos = itens.filter((i) => i.material_id && num(i.quantidade) > 0);
  const total = validos.reduce((s, i) => s + num(i.quantidade) * (comCusto ? (num(i.custo_unitario) || 0) : Number(mapas.mat[i.material_id]?.custo_unitario || 0)), 0);
  const precisaFarm = tipo !== "entrada";
  const pode = validos.length > 0 && (!precisaFarm || cab.farmacia_id) && (!corrigindo || cab.motivo_correcao.trim());

  const salvar = async (forcar = false) => {
    setSalvando(true); setErro(""); setSemSaldo("");
    try {
      const dados = {
        tipo, ...cab, farmacia_id: precisaFarm ? cab.farmacia_id : "", fornecedor_id: tipo === "distribuicao" ? "" : cab.fornecedor_id,
        substitui: inicial.substitui || "", permitir_sem_saldo: forcar,
        itens: validos.map((i) => ({ material_id: i.material_id, quantidade: num(i.quantidade), custo_unitario: comCusto ? num(i.custo_unitario) || 0 : undefined })),
      };
      // pedido da farmácia: registra o envio e marca o pedido como atendido de uma vez
      if (pedido) await rpc("mat_solicitacao_atender", { p_id: pedido.id, p_dados: dados });
      else await rpc("mat_movimento_registrar", { p_dados: dados });
      aoSalvar();
    } catch (e) {
      if (e.codigo === "sem_saldo") setSemSaldo(e.message);
      else tratar(e);
    }
    setSalvando(false);
  };

  const titulo = corrigindo ? "Corrigir movimentação" : pedido ? `Atender pedido · ${mapas.farm[inicial.farmacia_id]?.nome || ""}` : { entrada: "Nova entrada na central", distribuicao: "Novo envio para farmácia", compra_local: "Compra feita pela farmácia" }[tipo];
  return (
    <Janela titulo={titulo} aoFechar={aoFechar} largura={860}
      rodape={<>
        <span style={{ marginRight: "auto", fontSize: 13.5, color: T.textoSec, alignSelf: "center" }}>{validos.length} material(is) · Total <b style={{ color: T.texto }}>{moeda(total)}</b></span>
        <Botao onClick={aoFechar}>Cancelar</Botao>
        {semSaldo ? <Botao tipo="perigo" onClick={() => salvar(true)} desativado={salvando}>Registrar mesmo assim</Botao> : null}
        <Botao tipo="primario" onClick={() => salvar(false)} desativado={!pode || salvando}>{salvando ? "Salvando…" : corrigindo ? "Salvar correção" : pedido ? "Enviar e atender pedido" : "Registrar"}</Botao>
      </>}>
      {pedido ? (
        <div style={{ background: T.azulFundo, borderRadius: 8, padding: "10px 12px", fontSize: 13, color: T.texto, marginBottom: 14, lineHeight: 1.5 }}>
          A lista já vem com o que a farmácia pediu{itens.some((i) => i.sugerido) ? " e com o que está perto de acabar (marcado como sugerido)" : ""}. Ajuste as quantidades ou tire o que não vai mandar.
        </div>
      ) : null}
      {tipo !== "entrada" && !corrigindo && !pedido ? (
        <div role="group" aria-label="Tipo" style={{ display: "inline-flex", border: `1px solid ${T.linhaForte}`, borderRadius: 8, overflow: "hidden", marginBottom: 14 }}>
          {[["distribuicao", "Envio da central"], ["compra_local", "Comprado pela farmácia"]].map(([v, l]) => (
            <button key={v} type="button" onClick={() => setTipo(v)} aria-pressed={tipo === v} style={{ height: 32, padding: "0 14px", border: "none", fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer", background: tipo === v ? T.azul : T.branco, color: tipo === v ? T.branco : T.textoSec }}>{l}</button>
          ))}
        </div>
      ) : null}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(180px, 100%), 1fr))", gap: 12 }}>
        {precisaFarm ? (
          <Campo rotulo="Farmácia">
            <select value={cab.farmacia_id} onChange={(e) => setCab((c) => ({ ...c, farmacia_id: e.target.value }))} style={campoEstilo} autoFocus disabled={!!pedido}>
              <option value="">Escolha</option>
              {base.farmacias.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </Campo>
        ) : null}
        <Campo rotulo="Data"><input type="date" value={cab.data} max={hojeISO()} onChange={(e) => setCab((c) => ({ ...c, data: e.target.value }))} style={campoEstilo} /></Campo>
        {tipo !== "distribuicao" ? (
          <Campo rotulo="Fornecedor">
            <select value={cab.fornecedor_id} onChange={(e) => setCab((c) => ({ ...c, fornecedor_id: e.target.value }))} style={campoEstilo}>
              <option value="">Não informado</option>
              {base.fornecedores.filter((f) => f.ativo).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </Campo>
        ) : null}
        <Campo rotulo="Responsável"><input value={cab.responsavel} onChange={(e) => setCab((c) => ({ ...c, responsavel: e.target.value }))} placeholder="Quem comprou / separou" style={campoEstilo} /></Campo>
      </div>

      <div style={{ marginTop: 16, border: `1px solid ${T.linha}`, borderRadius: 8, overflow: "hidden" }}>
        {!celular ? (
          <div style={{ display: "grid", gridTemplateColumns: comCusto ? "1fr 110px 130px 110px 36px" : "1fr 110px 140px 110px 36px", gap: 8, padding: "8px 10px", background: T.fundo, fontSize: 11.5, fontWeight: 600, color: T.textoSec }}>
            <span>Material</span><span>Quantidade</span><span>{comCusto ? "Preço unit. (R$)" : "Saldo na central"}</span><span style={{ textAlign: "right" }}>Subtotal</span><span />
          </div>
        ) : null}
        {itens.map((i) => {
          const mat = mapas.mat[i.material_id];
          const q = num(i.quantidade);
          const custo = comCusto ? num(i.custo_unitario) || 0 : Number(mat?.custo_unitario || 0);
          const falta = tipo === "distribuicao" && mat?.estoque_central != null && q > mat.estoque_central;
          return (
            <div key={i.chave} style={{ display: "grid", gridTemplateColumns: celular ? "1fr 90px 36px" : comCusto ? "1fr 110px 130px 110px 36px" : "1fr 110px 140px 110px 36px", gap: 8, padding: "8px 10px", borderTop: `1px solid ${T.linha}`, alignItems: "center" }}>
              <div style={{ position: "relative", minWidth: 0 }}>
                <select value={i.material_id} onChange={(e) => mudarItem(i.chave, "material_id", e.target.value)} aria-label="Material" style={campoEstilo}>
                  <option value="">Escolha o material</option>
                  {porCategoria.map(([c, ms]) => <optgroup key={c} label={c}>{ms.map((m) => <option key={m.id} value={m.id}>{m.nome} ({m.unidade})</option>)}</optgroup>)}
                </select>
                {i.sugerido ? <span style={{ position: "absolute", right: 30, top: 9, fontSize: 10.5, fontWeight: 700, color: T.laranja, background: T.laranjaFundo, borderRadius: 4, padding: "1px 6px", pointerEvents: "none" }}>sugerido</span> : null}
              </div>
              <input value={i.quantidade} onChange={(e) => mudarItem(i.chave, "quantidade", e.target.value)} inputMode="decimal" placeholder="Qtd." aria-label="Quantidade" style={{ ...campoEstilo, borderColor: falta ? T.laranja : T.linhaForte }} />
              {celular ? null : comCusto ? (
                <input value={i.custo_unitario} onChange={(e) => mudarItem(i.chave, "custo_unitario", e.target.value)} inputMode="decimal" placeholder="0,00" aria-label="Preço unitário" style={campoEstilo} />
              ) : (
                <span style={{ fontSize: 12.5, color: falta ? T.laranja : T.textoSec, fontWeight: falta ? 700 : 400 }}>
                  {mat ? (mat.estoque_central == null ? "sem estoque central" : `${numero(mat.estoque_central)} ${mat.unidade}`) : ""}
                </span>
              )}
              {celular ? null : <span style={{ textAlign: "right", fontSize: 13, fontVariantNumeric: "tabular-nums" }}>{q > 0 ? moeda(q * custo) : "—"}</span>}
              <Botao pequeno tipo="fantasma" icone="fechar" titulo="Tirar linha" desativado={itens.length === 1} onClick={() => setItens((l) => l.filter((x) => x.chave !== i.chave))} />
              {celular && comCusto ? (
                <input value={i.custo_unitario} onChange={(e) => mudarItem(i.chave, "custo_unitario", e.target.value)} inputMode="decimal" placeholder="Preço unitário (R$)" aria-label="Preço unitário" style={{ ...campoEstilo, gridColumn: "1 / -1" }} />
              ) : null}
            </div>
          );
        })}
        <div style={{ padding: 10, borderTop: `1px solid ${T.linha}` }}>
          <Botao pequeno icone="mais" onClick={() => setItens((l) => [...l, linhaVazia()])}>Adicionar material</Botao>
        </div>
      </div>

      <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
        <Campo rotulo="Observação"><input value={cab.observacao} onChange={(e) => setCab((c) => ({ ...c, observacao: e.target.value }))} style={campoEstilo} /></Campo>
        {corrigindo ? (
          <Campo rotulo="Motivo da correção" ajuda="A movimentação antiga fica no histórico, marcada como corrigida.">
            <input value={cab.motivo_correcao} onChange={(e) => setCab((c) => ({ ...c, motivo_correcao: e.target.value }))} placeholder="Ex.: quantidade digitada errada" style={campoEstilo} />
          </Campo>
        ) : null}
        <Aviso>{erro}</Aviso>
        {semSaldo ? <Aviso tom="alerta">{semSaldo}. Se o material chegou por fora ou a contagem está desatualizada, dá pra registrar mesmo assim.</Aviso> : null}
      </div>
    </Janela>
  );
}

function Estornar({ mov, aoFechar, aoSalvar }) {
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  const confirmar = async () => {
    try { await rpc("mat_movimento_estornar", { p_id: mov.id, p_motivo: motivo }); aoSalvar(); } catch (e) { tratar(e); }
  };
  return (
    <Janela titulo="Estornar movimentação" aoFechar={aoFechar} largura={480}
      rodape={<><Botao onClick={aoFechar}>Cancelar</Botao><Botao tipo="perigo" onClick={confirmar} desativado={!motivo.trim()}>Estornar</Botao></>}>
      <p style={{ margin: "0 0 12px", fontSize: 13.5, color: T.textoSec, lineHeight: 1.5 }}>
        {TIPOS[mov.tipo].nome} de {dataBR(mov.data)}{mov.farmacia ? ` para ${mov.farmacia}` : ""} ({moeda(mov.total)}). Ela deixa de contar nos saldos e custos, mas continua no histórico com o motivo.
      </p>
      <Campo rotulo="Motivo"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus placeholder="Ex.: registrada em duplicidade" style={campoEstilo} /></Campo>
      <div style={{ marginTop: 12 }}><Aviso>{erro}</Aviso></div>
    </Janela>
  );
}

// =================================================================================================
// POR FARMÁCIA
// =================================================================================================
function PorFarmacia({ base, mapas, irPara, farmaciaInicial }) {
  const [farm, setFarm] = useState(() => farmaciaInicial || base.farmacias[0]?.id || "");
  const { analise, recarregarAnalise } = useAnalise(base);
  const [editarPerfil, setEditarPerfil] = useState(false);
  const podeEditar = temPermissao("materiais", "editar");
  const [r, setR] = useState(null);
  const [movs, setMovs] = useState([]);
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  useEffect(() => {
    if (!farm) return;
    setR(null);
    Promise.all([rpc("mat_farmacia_resumo", { p_farmacia_id: farm, p_meses: 12 }), rpc("mat_movimentos_listar", { p_filtros: { farmacia_id: farm, limite: 20 } })])
      .then(([a, b]) => { setR(a); setMovs(b); }).catch(tratar);
  }, [farm]); // eslint-disable-line react-hooks/exhaustive-deps

  const meses = r?.por_mes || [];
  const atual = Number(meses[meses.length - 1]?.custo || 0);
  const anterior = Number(meses[meses.length - 2]?.custo || 0);
  const comDados = meses.filter((m) => Number(m.custo) > 0);
  const media = comDados.length ? comDados.reduce((s, m) => s + Number(m.custo), 0) / comDados.length : 0;
  const variacao = anterior > 0 ? ((atual - anterior) / anterior) * 100 : null;

  return (
    <div>
      <Titulo titulo={r?.farmacia?.nome || "Materiais por farmácia"} subtitulo="Tudo que a unidade recebeu da central ou comprou por conta própria."
        acoes={<select value={farm} onChange={(e) => setFarm(e.target.value)} aria-label="Farmácia" style={{ ...campoEstilo, width: 240 }}>
          {base.farmacias.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
        </select>} />
      <Aviso>{erro}</Aviso>
      {farm && analise ? (() => {
        const pf = analise.perfil[farm];
        const alertasF = analise.alertas.filter((a) => a.farmacia_id === farm && !a.verificado);
        return (
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
            <div style={{ display: "flex", gap: 14, alignItems: "center", background: T.branco, border: `1px solid ${T.linha}`, borderRadius: 10, padding: "8px 12px", fontSize: 13 }}>
              {pf?.porte ? (
                <>
                  <span><span style={{ color: T.textoSec }}>Porte</span> <b>{nomePorte(pf.porte)}</b></span>
                  <span><span style={{ color: T.textoSec }}>Funcionários</span> <b>{pf.funcionarios ?? "—"}</b></span>
                  <span><span style={{ color: T.textoSec }}>Movimento</span> <b>{nomeMov(pf.movimento) ?? "—"}</b></span>
                </>
              ) : <span style={{ color: T.laranja, fontWeight: 600 }}>Perfil não cadastrado: sem ele, não dá para comparar com farmácias parecidas.</span>}
              {podeEditar ? <Botao pequeno tipo="fantasma" icone="lapis" onClick={() => setEditarPerfil(true)}>{pf?.porte ? "Editar" : "Cadastrar"}</Botao> : null}
            </div>
            {alertasF.length ? (
              <button type="button" onClick={() => irPara("mat-alertas", { farmacia: farm })} style={{ display: "flex", gap: 8, alignItems: "center", background: T.laranjaFundo, color: T.laranja, border: "none", borderRadius: 10, padding: "9px 12px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
                <Icone nome="alerta" tamanho={16} /> {alertasF.length} alerta(s) de consumo para conferir
              </button>
            ) : null}
          </div>
        );
      })() : null}
      {editarPerfil ? <EditarPerfil farmacia={mapas.farm[farm]} perfil={analise?.perfil[farm]} aoFechar={() => setEditarPerfil(false)} aoSalvar={() => { setEditarPerfil(false); recarregarAnalise(); }} /> : null}
      {!base.farmacias.length ? <Aviso tom="alerta">Nenhuma farmácia ativa cadastrada.</Aviso> : !r ? <Carregando /> : (
        <div style={{ display: "grid", gap: 14 }}>
          <Grade min={180}>
            <Indicador rotulo="Custo neste mês" valor={moeda(atual)} detalhe={variacao == null ? "sem mês anterior pra comparar" : `${variacao > 0 ? "+" : ""}${variacao.toFixed(0)}% sobre o mês passado`} tom={variacao > 25 ? "alerta" : undefined} />
            <Indicador rotulo="Mês passado" valor={moeda(anterior)} />
            <Indicador rotulo="Média mensal" valor={moeda(media)} detalhe={`${comDados.length} mês(es) com registro`} />
            <Indicador rotulo="Materiais diferentes" valor={r.por_material.length} detalhe="nos últimos 12 meses" />
          </Grade>
          <Cartao titulo="Custo mensal (últimos 12 meses)">
            <div style={{ height: 220 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={meses.map((m) => ({ ...m, custo: Number(m.custo), rotulo: mesNome(m.mes) }))} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={T.linha} />
                  <XAxis dataKey="rotulo" tick={{ fontSize: 11, fill: T.textoSec }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: T.textoSec }} axisLine={false} tickLine={false} width={64} tickFormatter={(v) => moeda(v).replace(",00", "")} />
                  <Tooltip formatter={(v) => moeda(v)} labelStyle={{ fontWeight: 700 }} cursor={{ fill: T.fundo }} />
                  <Bar dataKey="custo" name="Custo" fill={T.azul} radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Cartao>
          <Cartao titulo="Próximas reposições" sem_padding acao={<Botao pequeno tipo="fantasma" onClick={() => irPara("mat-previsao", { farmacia: farm })}>Ver previsão</Botao>}>
            {analise ? <TabelaPrevisao mapas={mapas} linhas={analise.previsoes.filter((p) => p.farmacia_id === farm)
              .sort((a, b) => (a.disponivel ? 0 : 1) - (b.disponivel ? 0 : 1) || (a.proxima || "").localeCompare(b.proxima || ""))} /> : <div style={{ padding: 16 }}><Carregando /></div>}
          </Cartao>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(380px, 100%), 1fr))", gap: 14 }}>
            <Cartao titulo="Custo por categoria" sem_padding>
              <Tabela linhas={r.por_categoria} chave={(l) => l.categoria} vazio="Nada recebido ainda."
                colunas={[
                  { titulo: "Categoria", valor: (l) => l.categoria },
                  { titulo: "Este mês", direita: true, valor: (l) => moeda(l.custo_mes) },
                  { titulo: "Mês passado", direita: true, valor: (l) => moeda(l.custo_mes_anterior) },
                  { titulo: "12 meses", direita: true, valor: (l) => moeda(l.custo_periodo) },
                ]} />
            </Cartao>
            <Cartao titulo="Materiais recebidos (12 meses)" sem_padding>
              <Tabela linhas={r.por_material} chave={(l) => l.material_id} vazio="Nada recebido ainda."
                colunas={[
                  { titulo: "Material", valor: (l) => l.material },
                  { titulo: "Quantidade", direita: true, valor: (l) => `${numero(l.quantidade)} ${l.unidade}` },
                  { titulo: "Reposições", direita: true, valor: (l) => l.vezes },
                  { titulo: "Última", valor: (l) => dataBR(l.ultima) },
                  { titulo: "Custo", direita: true, valor: (l) => moeda(l.custo) },
                ]} />
            </Cartao>
          </div>
          <Cartao titulo="Histórico de reposições" acao={<Botao pequeno tipo="fantasma" onClick={() => irPara("mat-distribuicao")}>Abrir distribuição</Botao>} sem_padding>
            <Tabela linhas={movs} vazio="Nenhum envio para esta farmácia."
              colunas={[
                { titulo: "Data", valor: (m) => dataBR(m.data) },
                { titulo: "Tipo", valor: (m) => <>{<Etiqueta tom={TIPOS[m.tipo].tom}>{TIPOS[m.tipo].nome}</Etiqueta>}{m.estornado ? <> <Etiqueta tom="vermelho">Corrigida</Etiqueta></> : null}</> },
                { titulo: "Materiais", quebra: true, valor: (m) => m.itens.map((i) => `${numero(i.quantidade)} ${i.material}`).join(", ") },
                { titulo: "Total", direita: true, valor: (m) => <span style={{ textDecoration: m.estornado ? "line-through" : "none" }}>{moeda(m.total)}</span> },
              ]} />
          </Cartao>
        </div>
      )}
    </div>
  );
}

// Perfil da farmácia (porte, funcionários, movimento): usado para comparar só unidades parecidas.
export function EditarPerfil({ farmacia, perfil, aoFechar, aoSalvar }) {
  const [f, setF] = useState({ porte: perfil?.porte || "", funcionarios: perfil?.funcionarios ?? "", movimento: perfil?.movimento || "" });
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  const salvar = async () => {
    try { await rpc("mat_perfil_salvar", { p_dados: { farmacia_id: farmacia.id, ...f, funcionarios: String(f.funcionarios) } }); aoSalvar(); } catch (e) { tratar(e); }
  };
  return (
    <Janela titulo={`Perfil · ${farmacia?.nome || ""}`} aoFechar={aoFechar} largura={520}
      rodape={<><Botao onClick={aoFechar}>Cancelar</Botao><Botao tipo="primario" onClick={salvar}>Salvar</Botao></>}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
        <Campo rotulo="Porte">
          <select value={f.porte} onChange={(e) => setF({ ...f, porte: e.target.value })} style={campoEstilo}>
            <option value="">Não informado</option>
            {PORTES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Funcionários"><input value={f.funcionarios} onChange={(e) => setF({ ...f, funcionarios: e.target.value.replace(/\D/g, "") })} inputMode="numeric" style={campoEstilo} /></Campo>
        <Campo rotulo="Movimento de clientes">
          <select value={f.movimento} onChange={(e) => setF({ ...f, movimento: e.target.value })} style={campoEstilo}>
            <option value="">Não informado</option>
            {MOVIMENTOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Campo>
      </div>
      <p style={{ fontSize: 12.5, color: T.textoTer, margin: "12px 0 0" }}>Os alertas só comparam farmácias do mesmo porte (e do mesmo movimento, quando há pelo menos 3 parecidas). Com o nº de funcionários, a comparação é por pessoa.</p>
      <div style={{ marginTop: 12 }}><Aviso>{erro}</Aviso></div>
    </Janela>
  );
}
