// Controle de Materiais e Redução de Desperdícios — etapa 1
// Cadastro, entradas (compras), distribuição às farmácias, compras feitas pelas farmácias e
// histórico por farmácia. Material de consumo interno (limpeza, água, papel...), NÃO medicamentos.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { rpc, temPermissao } from "./api";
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

export default function Materiais({ pagina, irPara, params }) {
  const b = useBase();
  if (b.erro) return <Aviso>{b.erro}</Aviso>;
  if (!b.base) return <Carregando />;
  const props = { ...b, irPara };
  switch (pagina) {
    case "mat-painel": return <PainelMateriais {...props} />;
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

function PainelMateriais({ irPara }) {
  const [periodo, setPeriodo] = useState("mes");
  const [d, setD] = useState(null);
  const [ultimas, setUltimas] = useState([]);
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  useEffect(() => {
    const [de, ate] = intervalo(periodo);
    setD(null);
    Promise.all([rpc("mat_painel", { p_de: de, p_ate: ate }), rpc("mat_movimentos_listar", { p_filtros: { limite: 8, incluir_estornados: false } })])
      .then(([p, u]) => { setD(p); setUltimas(u); })
      .catch(tratar);
  }, [periodo]); // eslint-disable-line react-hooks/exhaustive-deps

  const maxFarm = Math.max(1, ...(d?.por_farmacia || []).map((f) => Number(f.custo)));
  return (
    <div>
      <Titulo titulo="Controle de materiais" subtitulo="Materiais de consumo interno das farmácias: compras, envios e custos."
        acoes={<select value={periodo} onChange={(e) => setPeriodo(e.target.value)} style={{ ...campoEstilo, width: 170 }} aria-label="Período">
          {PERIODOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>} />
      <Aviso>{erro}</Aviso>
      {!d ? <Carregando /> : (
        <div style={{ display: "grid", gap: 14 }}>
          <Grade min={190}>
            <Indicador rotulo="Compras da central" valor={moeda(d.compras_central)} detalhe="entradas registradas" />
            <Indicador rotulo="Compras pelas farmácias" valor={moeda(d.compras_locais)} detalhe="sem passar pela central" />
            <Indicador rotulo="Custo enviado às farmácias" valor={moeda(d.custo_distribuido)} detalhe={`${d.envios} envio(s)`} />
            <Indicador rotulo="Estoque baixo na central" valor={d.estoque_baixo.length} tom={d.estoque_baixo.length ? "alerta" : undefined} detalhe="materiais no mínimo ou abaixo" />
          </Grade>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(380px, 100%), 1fr))", gap: 14 }}>
            <Cartao titulo="Custo por farmácia" sem_padding>
              <Tabela linhas={d.por_farmacia} vazio="Nenhum envio no período." chave={(l) => l.farmacia_id}
                aoClicar={(l) => irPara("mat-farmacias", { farmacia: l.farmacia_id })}
                colunas={[
                  { titulo: "Farmácia", valor: (l) => l.farmacia || "—" },
                  { titulo: "", valor: (l) => <div style={{ width: 120, height: 6, background: T.fundo, borderRadius: 3 }}><div style={{ width: `${(100 * l.custo) / maxFarm}%`, height: 6, background: T.azul, borderRadius: 3 }} /></div> },
                  { titulo: "Envios", direita: true, valor: (l) => l.envios },
                  { titulo: "Custo", direita: true, valor: (l) => moeda(l.custo) },
                ]} />
            </Cartao>
            <Cartao titulo="Materiais que mais pesaram" sem_padding>
              <Tabela linhas={d.mais_usados} vazio="Nenhum envio no período." chave={(l) => l.material}
                colunas={[
                  { titulo: "Material", valor: (l) => l.material },
                  { titulo: "Quantidade", direita: true, valor: (l) => `${numero(l.quantidade)} ${l.unidade}` },
                  { titulo: "Custo", direita: true, valor: (l) => moeda(l.custo) },
                ]} />
            </Cartao>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(380px, 100%), 1fr))", gap: 14 }}>
            <Cartao titulo="Últimas movimentações" acao={<Botao pequeno tipo="fantasma" onClick={() => irPara("mat-distribuicao")}>Ver todas</Botao>} sem_padding>
              <Tabela linhas={ultimas} vazio="Nada registrado ainda."
                colunas={[
                  { titulo: "Data", valor: (l) => dataBR(l.data) },
                  { titulo: "Tipo", valor: (l) => <Etiqueta tom={TIPOS[l.tipo].tom}>{TIPOS[l.tipo].nome}</Etiqueta> },
                  { titulo: "Farmácia / fornecedor", valor: (l) => l.farmacia || l.fornecedor || "Central" },
                  { titulo: "Total", direita: true, valor: (l) => moeda(l.total) },
                ]} />
            </Cartao>
            <Cartao titulo="Estoque baixo na central" sem_padding>
              <Tabela linhas={d.estoque_baixo} vazio="Nenhum material abaixo do mínimo." chave={(l) => l.material}
                colunas={[
                  { titulo: "Material", valor: (l) => l.material },
                  { titulo: "Saldo", direita: true, valor: (l) => `${numero(l.saldo)} ${l.unidade}` },
                  { titulo: "Mínimo", direita: true, valor: (l) => numero(l.minimo) },
                ]} />
            </Cartao>
          </div>
        </div>
      )}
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
  const [tipo, setTipo] = useState(inicial.tipo);
  const [cab, setCab] = useState({
    farmacia_id: inicial.farmacia_id || "", data: inicial.data || hojeISO(), fornecedor_id: inicial.fornecedor_id || "",
    responsavel: inicial.responsavel || "", observacao: inicial.observacao || "", motivo_correcao: "",
  });
  const [itens, setItens] = useState(inicial.itens?.length
    ? inicial.itens.map((i) => ({ ...linhaVazia(), material_id: i.material_id, quantidade: String(i.quantidade), custo_unitario: String(i.custo_unitario) }))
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
      await rpc("mat_movimento_registrar", { p_dados: {
        tipo, ...cab, farmacia_id: precisaFarm ? cab.farmacia_id : "", fornecedor_id: tipo === "distribuicao" ? "" : cab.fornecedor_id,
        substitui: inicial.substitui || "", permitir_sem_saldo: forcar,
        itens: validos.map((i) => ({ material_id: i.material_id, quantidade: num(i.quantidade), custo_unitario: comCusto ? num(i.custo_unitario) || 0 : undefined })),
      } });
      aoSalvar();
    } catch (e) {
      if (e.codigo === "sem_saldo") setSemSaldo(e.message);
      else tratar(e);
    }
    setSalvando(false);
  };

  const titulo = corrigindo ? "Corrigir movimentação" : { entrada: "Nova entrada na central", distribuicao: "Novo envio para farmácia", compra_local: "Compra feita pela farmácia" }[tipo];
  return (
    <Janela titulo={titulo} aoFechar={aoFechar} largura={860}
      rodape={<>
        <span style={{ marginRight: "auto", fontSize: 13.5, color: T.textoSec, alignSelf: "center" }}>{validos.length} material(is) · Total <b style={{ color: T.texto }}>{moeda(total)}</b></span>
        <Botao onClick={aoFechar}>Cancelar</Botao>
        {semSaldo ? <Botao tipo="perigo" onClick={() => salvar(true)} desativado={salvando}>Registrar mesmo assim</Botao> : null}
        <Botao tipo="primario" onClick={() => salvar(false)} desativado={!pode || salvando}>{salvando ? "Salvando…" : corrigindo ? "Salvar correção" : "Registrar"}</Botao>
      </>}>
      {tipo !== "entrada" && !corrigindo ? (
        <div role="group" aria-label="Tipo" style={{ display: "inline-flex", border: `1px solid ${T.linhaForte}`, borderRadius: 8, overflow: "hidden", marginBottom: 14 }}>
          {[["distribuicao", "Envio da central"], ["compra_local", "Comprado pela farmácia"]].map(([v, l]) => (
            <button key={v} type="button" onClick={() => setTipo(v)} aria-pressed={tipo === v} style={{ height: 32, padding: "0 14px", border: "none", fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer", background: tipo === v ? T.azul : T.branco, color: tipo === v ? T.branco : T.textoSec }}>{l}</button>
          ))}
        </div>
      ) : null}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(180px, 100%), 1fr))", gap: 12 }}>
        {precisaFarm ? (
          <Campo rotulo="Farmácia">
            <select value={cab.farmacia_id} onChange={(e) => setCab((c) => ({ ...c, farmacia_id: e.target.value }))} style={campoEstilo} autoFocus>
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
              <select value={i.material_id} onChange={(e) => mudarItem(i.chave, "material_id", e.target.value)} aria-label="Material" style={campoEstilo}>
                <option value="">Escolha o material</option>
                {porCategoria.map(([c, ms]) => <optgroup key={c} label={c}>{ms.map((m) => <option key={m.id} value={m.id}>{m.nome} ({m.unidade})</option>)}</optgroup>)}
              </select>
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
function PorFarmacia({ base, irPara, farmaciaInicial }) {
  const [farm, setFarm] = useState(() => farmaciaInicial || base.farmacias[0]?.id || "");
  const [r, setR] = useState(null);
  const [movs, setMovs] = useState([]);
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  useEffect(() => {
    if (!farm) return;
    setR(null);
    Promise.all([rpc("mat_farmacia_resumo", { p_farmacia_id: farm, p_meses: 12 }), rpc("mat_movimentos_listar", { p_filtros: { farmacia_id: farm, limite: 50 } })])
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
