// Configurações da Plataforma: categorias e fornecedores de materiais e registro de auditoria.
import { useCallback, useEffect, useState } from "react";
import { rpc, temPermissao } from "./api";
import { useTratarErro } from "./Shell";
import { T, Botao, Campo, Cartao, Tabela, Titulo, Aviso, Carregando, Etiqueta, Janela, campoEstilo, dataHora } from "./ui";

const ACOES = { criar: "Criou", editar: "Editou", registrar: "Registrou", corrigir: "Corrigiu", estornar: "Estornou", permissao: "Mudou permissão",
  verificar: "Verificou", atender: "Atendeu", recusar: "Não atendeu", cancelar: "Cancelou" };
const TIPOS_MOV = { entrada: "Entrada na central", distribuicao: "Envio para farmácia", compra_local: "Compra da farmácia", ajuste: "Ajuste de saldo" };
const ENTIDADES = { material: "material", movimento: "movimentação", categoria: "categoria", fornecedor: "fornecedor", usuario: "usuário",
  perfil: "perfil de farmácia", alerta: "alerta de consumo", solicitacao: "pedido de material" };

export default function Configuracoes() {
  const [aba, setAba] = useState("materiais");
  return (
    <div>
      <Titulo titulo="Configurações" subtitulo="Cadastros de apoio e registro de tudo que foi alterado na Plataforma." />
      <div role="tablist" style={{ display: "flex", gap: 18, borderBottom: `1px solid ${T.linha}`, marginBottom: 16 }}>
        {[["materiais", "Categorias e fornecedores"], ["perfis", "Perfil das farmácias"], ["auditoria", "Auditoria"]].map(([id, l]) => (
          <button key={id} type="button" role="tab" aria-selected={aba === id} onClick={() => setAba(id)} style={{
            background: "none", border: "none", padding: "8px 0", marginBottom: -1, cursor: "pointer", fontFamily: "inherit", fontSize: 13.5,
            fontWeight: aba === id ? 700 : 500, color: aba === id ? T.azul : T.textoSec, borderBottom: `2px solid ${aba === id ? T.azul : "transparent"}`,
          }}>{l}</button>
        ))}
      </div>
      {aba === "materiais" ? <CadastrosMateriais /> : aba === "perfis" ? <PerfisFarmacias /> : <Auditoria />}
    </div>
  );
}

function CadastrosMateriais() {
  const [base, setBase] = useState(null);
  const [erro, setErro] = useState("");
  const [editando, setEditando] = useState(null);
  const tratar = useTratarErro(setErro);
  const podeEditar = temPermissao("materiais", "editar");
  const ler = useCallback(async () => { try { setBase(await rpc("mat_dados_base")); } catch (e) { tratar(e); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ler(); }, [ler]);
  if (!temPermissao("materiais")) return <Aviso tom="alerta">Você não tem acesso ao Controle de materiais.</Aviso>;
  if (!base) return erro ? <Aviso>{erro}</Aviso> : <Carregando />;
  const usoCat = (id) => base.materiais.filter((m) => m.categoria_id === id).length;
  const usoForn = (id) => base.materiais.filter((m) => m.fornecedor_id === id).length;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(360px, 100%), 1fr))", gap: 14 }}>
      <Aviso>{erro}</Aviso>
      <Cartao titulo="Categorias de materiais" sem_padding acao={podeEditar ? <Botao pequeno icone="mais" onClick={() => setEditando({ tipo: "categoria", dados: { nome: "", ativa: true } })}>Nova</Botao> : null}>
        <Tabela linhas={base.categorias} aoClicar={podeEditar ? (c) => setEditando({ tipo: "categoria", dados: c }) : undefined}
          colunas={[
            { titulo: "Categoria", valor: (c) => c.nome },
            { titulo: "Materiais", direita: true, valor: (c) => usoCat(c.id) },
            { titulo: "", valor: (c) => (c.ativa ? null : <Etiqueta>Inativa</Etiqueta>) },
          ]} />
      </Cartao>
      <Cartao titulo="Fornecedores" sem_padding acao={podeEditar ? <Botao pequeno icone="mais" onClick={() => setEditando({ tipo: "fornecedor", dados: { nome: "", contato: "", ativo: true } })}>Novo</Botao> : null}>
        <Tabela linhas={base.fornecedores} vazio="Nenhum fornecedor cadastrado." aoClicar={podeEditar ? (f) => setEditando({ tipo: "fornecedor", dados: f }) : undefined}
          colunas={[
            { titulo: "Fornecedor", valor: (f) => f.nome },
            { titulo: "Contato", valor: (f) => f.contato || "—" },
            { titulo: "Materiais", direita: true, valor: (f) => usoForn(f.id) },
            { titulo: "", valor: (f) => (f.ativo ? null : <Etiqueta>Inativo</Etiqueta>) },
          ]} />
      </Cartao>
      {editando ? <EditarCadastro {...editando} aoFechar={() => setEditando(null)} aoSalvar={() => { setEditando(null); ler(); }} /> : null}
    </div>
  );
}

function EditarCadastro({ tipo, dados, aoFechar, aoSalvar }) {
  const [f, setF] = useState(dados);
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  const campoAtivo = tipo === "categoria" ? "ativa" : "ativo";
  const salvar = async () => {
    const corpo = { nome: f.nome, contato: f.contato, [campoAtivo]: f[campoAtivo] };
    if (f.id) corpo.id = f.id;
    try { await rpc("mat_cadastro_simples_salvar", { p_tipo: tipo, p_dados: corpo }); aoSalvar(); } catch (e) { tratar(e); }
  };
  return (
    <Janela titulo={`${f.id ? "Editar" : "Novo"} ${tipo === "categoria" ? "categoria" : "fornecedor"}`} aoFechar={aoFechar} largura={460}
      rodape={<><Botao onClick={aoFechar}>Cancelar</Botao><Botao tipo="primario" onClick={salvar} desativado={!f.nome?.trim()}>Salvar</Botao></>}>
      <div style={{ display: "grid", gap: 12 }}>
        <Campo rotulo="Nome"><input value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} autoFocus style={campoEstilo} /></Campo>
        {tipo === "fornecedor" ? <Campo rotulo="Contato (telefone, e-mail)"><input value={f.contato || ""} onChange={(e) => setF({ ...f, contato: e.target.value })} style={campoEstilo} /></Campo> : null}
        {f.id ? (
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
            <input type="checkbox" checked={!!f[campoAtivo]} onChange={(e) => setF({ ...f, [campoAtivo]: e.target.checked })} /> Ativo (aparece nas listas)
          </label>
        ) : null}
        <Aviso>{erro}</Aviso>
      </div>
    </Janela>
  );
}

function Auditoria() {
  const [lista, setLista] = useState(null);
  const [modulo, setModulo] = useState("");
  const [erro, setErro] = useState("");
  const tratar = useTratarErro(setErro);
  useEffect(() => {
    setLista(null);
    rpc("plat_auditoria_listar", { p_limite: 300, p_modulo: modulo || null }).then(setLista).catch(tratar);
  }, [modulo]); // eslint-disable-line react-hooks/exhaustive-deps
  const resumo = (a) => {
    const d = a.detalhes || {};
    if (a.acao === "permissao") return `${d.modulo}: ${d.nivel || "sem acesso"}`;
    if (a.entidade === "movimento") return [TIPOS_MOV[d.tipo] || d.tipo, d.motivo, d.motivo_correcao, d.itens ? `${d.itens.length} material(is)` : null].filter(Boolean).join(" · ");
    if (a.entidade === "material" && d.depois) return d.depois.nome;
    return d.nome || "";
  };
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
        <Campo rotulo="Módulo">
          <select value={modulo} onChange={(e) => setModulo(e.target.value)} style={{ ...campoEstilo, width: 220 }}>
            <option value="">Todos</option>
            <option value="materiais">Controle de materiais</option>
            <option value="plataforma">Usuários e permissões</option>
          </select>
        </Campo>
      </div>
      <Aviso>{erro}</Aviso>
      {!lista ? <Carregando /> : (
        <Cartao sem_padding>
          <Tabela linhas={lista} vazio="Nenhuma alteração registrada ainda."
            colunas={[
              { titulo: "Quando", valor: (a) => dataHora(a.criado_em) },
              { titulo: "Quem", valor: (a) => <span style={{ fontFamily: "monospace" }}>{a.usuario}</span> },
              { titulo: "O quê", valor: (a) => `${ACOES[a.acao] || a.acao} ${ENTIDADES[a.entidade] || a.entidade || ""}` },
              { titulo: "Detalhe", quebra: true, valor: (a) => <span style={{ color: T.textoSec }}>{resumo(a)}</span> },
            ]} />
        </Cartao>
      )}
    </div>
  );
}

// Perfil das farmácias em uma tabela só: muda e salva na hora.
const PORTES = [["pequena", "Pequena"], ["media", "Média"], ["grande", "Grande"]];
const MOVIMENTOS = [["baixo", "Baixo"], ["medio", "Médio"], ["alto", "Alto"]];

function PerfisFarmacias() {
  const [base, setBase] = useState(null);
  const [perfis, setPerfis] = useState({});
  const [erro, setErro] = useState("");
  const [salvo, setSalvo] = useState("");
  const tratar = useTratarErro(setErro);
  const podeEditar = temPermissao("materiais", "editar");
  useEffect(() => {
    if (!temPermissao("materiais")) return;
    Promise.all([rpc("mat_dados_base"), rpc("mat_dados_consumo", { p_dias: 30 })])
      .then(([b, c]) => { setBase(b); setPerfis(Object.fromEntries(c.perfis.map((p) => [p.farmacia_id, p]))); })
      .catch(tratar);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!temPermissao("materiais")) return <Aviso tom="alerta">Você não tem acesso ao Controle de materiais.</Aviso>;
  if (!base) return erro ? <Aviso>{erro}</Aviso> : <Carregando />;

  const salvar = async (farmacia_id, campo, valor) => {
    const novo = { porte: "", funcionarios: "", movimento: "", ...perfis[farmacia_id], [campo]: valor };
    setPerfis((p) => ({ ...p, [farmacia_id]: novo }));
    setErro(""); setSalvo("");
    try {
      await rpc("mat_perfil_salvar", { p_dados: { farmacia_id, porte: novo.porte || "", movimento: novo.movimento || "", funcionarios: novo.funcionarios == null ? "" : String(novo.funcionarios) } });
      setSalvo(base.farmacias.find((f) => f.id === farmacia_id)?.nome || "");
    } catch (e) { tratar(e); }
  };
  const sel = { ...campoEstilo, height: 32, width: 130 };
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <p style={{ margin: 0, fontSize: 13.5, color: T.textoSec, lineHeight: 1.5 }}>
        Preencha uma vez. Os alertas de consumo só comparam farmácias do mesmo porte, e por funcionário quando o número é informado.
      </p>
      <Aviso>{erro}</Aviso>
      {salvo ? <Aviso tom="ok">Salvo: {salvo}</Aviso> : null}
      <Cartao sem_padding>
        <Tabela linhas={base.farmacias} vazio="Nenhuma farmácia ativa."
          colunas={[
            { titulo: "Farmácia", valor: (f) => <span style={{ fontWeight: 600 }}>{f.nome}</span> },
            { titulo: "Porte", valor: (f) => (
              <select value={perfis[f.id]?.porte || ""} disabled={!podeEditar} onChange={(e) => salvar(f.id, "porte", e.target.value)} aria-label={`Porte de ${f.nome}`} style={sel}>
                <option value="">—</option>{PORTES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>) },
            { titulo: "Funcionários", valor: (f) => (
              <input defaultValue={perfis[f.id]?.funcionarios ?? ""} disabled={!podeEditar} inputMode="numeric" aria-label={`Funcionários de ${f.nome}`}
                onBlur={(e) => { const v = e.target.value.replace(/\D/g, ""); if (String(perfis[f.id]?.funcionarios ?? "") !== v) salvar(f.id, "funcionarios", v); }}
                style={{ ...campoEstilo, height: 32, width: 80 }} />) },
            { titulo: "Movimento de clientes", valor: (f) => (
              <select value={perfis[f.id]?.movimento || ""} disabled={!podeEditar} onChange={(e) => salvar(f.id, "movimento", e.target.value)} aria-label={`Movimento de ${f.nome}`} style={sel}>
                <option value="">—</option>{MOVIMENTOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>) },
          ]} />
      </Cartao>
    </div>
  );
}
