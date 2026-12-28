// Usuários e permissões por módulo. Os logins são os mesmos do sistema (cadastro de farmácias);
// aqui só se define o que cada um pode acessar. A conferência acontece no banco.
import { useCallback, useEffect, useState } from "react";
import { rpc, recarregarPermissoes, sessaoAtual } from "./api";
import { useTratarErro } from "./Shell";
import { T, Cartao, Tabela, Titulo, Aviso, Carregando, Etiqueta, campoEstilo } from "./ui";

const MODULOS = [
  { id: "plataforma", nome: "Área administrativa", niveis: [["", "Sem acesso"], ["admin", "Administrador"]],
    ajuda: "Entra na Plataforma (em vez da tela da farmácia) e gerencia usuários e configurações." },
  { id: "materiais", nome: "Controle de materiais", niveis: [["", "Sem acesso"], ["ver", "Só consulta"], ["editar", "Registra e corrige"], ["admin", "Total"]],
    ajuda: "Cadastro de materiais, entradas, envios às farmácias e custos." },
];

export default function Usuarios() {
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState("");
  const [busca, setBusca] = useState("");
  const tratar = useTratarErro(setErro);
  const eu = sessaoAtual()?.usuario;

  const ler = useCallback(async () => {
    try { setLista(await rpc("plat_usuarios_listar")); } catch (e) { tratar(e); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ler(); }, [ler]);

  const definir = async (usuario, modulo, nivel) => {
    setSalvando(`${usuario}:${modulo}`); setErro(""); setOk("");
    try {
      await rpc("plat_permissao_definir", { p_usuario: usuario, p_modulo: modulo, p_nivel: nivel || null });
      setOk("Permissão atualizada. Vale no próximo acesso da pessoa.");
      if (usuario === eu) await recarregarPermissoes();
      await ler();
    } catch (e) { tratar(e); }
    setSalvando("");
  };

  const filtrados = (lista || []).filter((u) => !busca || `${u.nome} ${u.usuario}`.toLowerCase().includes(busca.toLowerCase()));
  return (
    <div>
      <Titulo titulo="Usuários e permissões" subtitulo="Os logins são os mesmos de hoje. Aqui você define quais módulos cada um pode usar." />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))", gap: 12, marginBottom: 14 }}>
        {MODULOS.map((m) => (
          <div key={m.id} style={{ background: T.branco, border: `1px solid ${T.linha}`, borderRadius: 10, padding: "12px 14px" }}>
            <div style={{ fontSize: 13.5, fontWeight: 700 }}>{m.nome}</div>
            <div style={{ fontSize: 12.5, color: T.textoSec, marginTop: 2 }}>{m.ajuda}</div>
          </div>
        ))}
      </div>
      <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar usuário ou farmácia" aria-label="Buscar" style={{ ...campoEstilo, maxWidth: 320, marginBottom: 12 }} />
      <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
        <Aviso>{erro}</Aviso>
        <Aviso tom="ok">{ok}</Aviso>
      </div>
      {!lista ? <Carregando /> : (
        <Cartao sem_padding>
          <Tabela linhas={filtrados} chave={(u) => u.usuario}
            colunas={[
              { titulo: "Nome", valor: (u) => <span style={{ fontWeight: 600 }}>{u.nome}</span> },
              { titulo: "Usuário", valor: (u) => <span style={{ fontFamily: "monospace" }}>{u.usuario}</span> },
              { titulo: "Situação", valor: (u) => (u.ativa ? <Etiqueta tom="verde">Ativo</Etiqueta> : <Etiqueta>Desativado</Etiqueta>) },
              ...MODULOS.map((m) => ({
                titulo: m.nome,
                valor: (u) => (
                  <select value={u.permissoes?.[m.id] || ""} disabled={!u.ativa || salvando === `${u.usuario}:${m.id}`}
                    onChange={(e) => definir(u.usuario, m.id, e.target.value)} aria-label={`${m.nome} de ${u.nome}`}
                    style={{ ...campoEstilo, height: 32, width: 170, background: u.permissoes?.[m.id] ? T.azulFundo : T.branco }}>
                    {m.niveis.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                ),
              })),
            ]} />
        </Cartao>
      )}
      <p style={{ fontSize: 12.5, color: T.textoTer, marginTop: 10 }}>
        Logins de farmácia sem "Área administrativa" continuam entrando direto na tela de pedidos, como hoje. Senhas e cadastro dos logins ficam em Farmácias.
      </p>
    </div>
  );
}
