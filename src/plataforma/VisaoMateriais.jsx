// Quadro do Controle de Materiais dentro da Visão geral (só pra quem tem acesso ao módulo).
import { useEffect, useState } from "react";
import { rpc, sessaoAtual, temPermissao } from "./api";
import { T, Botao, Grade, Indicador, moeda } from "./ui";

export default function VisaoMateriais({ irPara }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    if (!sessaoAtual() || !temPermissao("materiais")) return;
    rpc("mat_painel", {}).then(setD).catch(() => setD(null));
  }, []);
  if (!d) return null;
  return (
    <section style={{ marginTop: 28 }}>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 10 }}>
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: T.texto }}>Controle de materiais — este mês</h3>
        <span style={{ marginLeft: "auto" }}><Botao pequeno onClick={() => irPara("mat-painel")}>Abrir módulo</Botao></span>
      </div>
      <Grade min={190}>
        <Indicador rotulo="Compras da central" valor={moeda(d.compras_central)} />
        <Indicador rotulo="Compras pelas farmácias" valor={moeda(d.compras_locais)} />
        <Indicador rotulo="Enviado às farmácias" valor={moeda(d.custo_distribuido)} detalhe={`${d.envios} envio(s)`} />
        <Indicador rotulo="Estoque baixo na central" valor={d.estoque_baixo.length} tom={d.estoque_baixo.length ? "alerta" : undefined} />
      </Grade>
    </section>
  );
}
