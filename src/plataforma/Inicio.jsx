// Tela inicial da Plataforma: um card por módulo. Clica no card e entra só naquele módulo.
import { useEffect, useState } from "react";
import { rpc, sessaoAtual, temPermissao } from "./api";
import { T, Icone, moeda, useCelular } from "./ui";

export default function Inicio({ modulos, irPara, usuario, resumo }) {
  const celular = useCelular();
  const [mat, setMat] = useState(null);
  useEffect(() => {
    if (!sessaoAtual() || !temPermissao("materiais")) return;
    Promise.all([rpc("mat_painel", {}), rpc("mat_solicitacoes_listar", { p_status: "pendente" }).catch(() => [])])
      .then(([p, sol]) => setMat({ ...p, pedidos: sol.length })).catch(() => setMat(null));
  }, []);

  const hora = new Date().getHours();
  const saudacao = hora < 12 ? "Bom dia" : hora < 18 ? "Boa tarde" : "Boa noite";

  // Números reais de cada módulo (sem número quando não há dado).
  const numeros = {
    pedidos: [
      { rotulo: "pendentes", valor: resumo.pendentes, alerta: resumo.urgentes > 0 ? `${resumo.urgentes} urgente(s)` : null },
      { rotulo: "aguardando depósito", valor: resumo.aguardandoDeposito },
      { rotulo: "manutenções abertas", valor: resumo.manutencoes },
    ],
    materiais: mat ? [
      { rotulo: "pedidos das farmácias", valor: mat.pedidos, alerta: mat.pedidos > 0 ? "aguardando envio" : null },
      { rotulo: "enviado este mês", valor: moeda(mat.custo_distribuido) },
      { rotulo: "estoque baixo", valor: mat.estoque_baixo.length },
    ] : [],
    farmacias: [{ rotulo: "farmácias ativas", valor: resumo.farmaciasAtivas }],
  };

  return (
    <div style={{ maxWidth: 1180 }}>
      <div style={{ marginBottom: celular ? 18 : 26 }}>
        <h1 style={{ margin: 0, fontSize: celular ? 22 : 26, fontWeight: 800, color: T.texto, letterSpacing: "-0.01em" }}>{saudacao}{usuario?.nome ? `, ${usuario.nome}` : ""}</h1>
        <p style={{ margin: "4px 0 0", color: T.textoSec, fontSize: 14 }}>Escolha o módulo que você quer abrir.</p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${celular ? "100%" : "320px"}, 1fr))`, gap: celular ? 12 : 16 }}>
        {modulos.map((m) => {
          const nums = numeros[m.id] || [];
          const principal = m.id === "pedidos";
          return (
            <button key={m.id} type="button" onClick={() => irPara(m.inicio)} className="plat-card-modulo"
              style={{
                textAlign: "left", fontFamily: "inherit", cursor: "pointer", background: T.branco, color: T.texto,
                border: `1px solid ${principal ? T.azul : T.linha}`, borderRadius: 14, padding: celular ? 16 : 20,
                display: "flex", flexDirection: "column", gap: 14, minHeight: celular ? 0 : 190,
                boxShadow: principal ? `inset 0 0 0 1px ${T.azul}` : "none", transition: "border-color .15s, box-shadow .15s, transform .15s",
              }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                <span style={{ width: 44, height: 44, borderRadius: 11, flexShrink: 0, display: "grid", placeItems: "center", background: principal ? T.azul : T.azulFundo, color: principal ? T.branco : T.azul }}>
                  <Icone nome={m.icone} tamanho={22} />
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>{m.titulo}</div>
                  <div style={{ fontSize: 13, color: T.textoSec, marginTop: 3, lineHeight: 1.45 }}>{m.descricao}</div>
                </div>
              </div>
              {nums.length ? (
                <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: "auto" }}>
                  {nums.map((n) => (
                    <div key={n.rotulo}>
                      <div style={{ fontSize: 20, fontWeight: 800, color: T.texto, fontVariantNumeric: "tabular-nums" }}>{n.valor ?? "—"}</div>
                      <div style={{ fontSize: 11.5, color: T.textoSec }}>{n.rotulo}</div>
                      {n.alerta ? <div style={{ fontSize: 11.5, color: T.vermelho, fontWeight: 700, marginTop: 2 }}>{n.alerta}</div> : null}
                    </div>
                  ))}
                </div>
              ) : <div style={{ marginTop: "auto" }} />}
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 700, color: T.azul, borderTop: `1px solid ${T.linha}`, paddingTop: 12 }}>
                Abrir <Icone nome="seta" tamanho={15} />
                {m.itens.length > 1 ? <span style={{ marginLeft: "auto", fontSize: 12, fontWeight: 500, color: T.textoTer }}>{m.itens.length} telas</span> : null}
              </div>
            </button>
          );
        })}
      </div>
      <style>{`.plat-card-modulo:hover{border-color:${T.azul} !important;transform:translateY(-1px)}.plat-card-modulo:focus-visible{outline:2px solid ${T.azul};outline-offset:2px}`}</style>
    </div>
  );
}
