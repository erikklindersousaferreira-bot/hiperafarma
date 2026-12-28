// Inteligência do Controle de materiais: ritmo de consumo, previsão de reposição, sugestão de envio,
// sugestão de compra da central e alertas de consumo fora do padrão.
// Tudo calculado a partir do histórico real de envios e compras das farmácias. Quando o histórico é
// pequeno, a previsão fica "indisponível" em vez de inventar número.
// Os alertas nunca acusam ninguém: mostram os números e explicam a comparação.

const DIA = 86400000;
const dt = (s) => new Date(String(s).slice(0, 10) + "T12:00:00");
const dias = (a, b) => Math.round((dt(b) - dt(a)) / DIA);
const somaDias = (s, n) => {
  const d = new Date(dt(s).getTime() + n * DIA);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const mediana = (l) => {
  if (!l.length) return null;
  const s = [...l].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const arred = (v, casas = 1) => Math.round(v * 10 ** casas) / 10 ** casas;
const fmtR = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtN = (v) => (Number(v) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 });

export const MIN_REPOSICOES = 3; // abaixo disso: previsão indisponível
const PORTE = { pequena: "pequeno", media: "médio", grande: "grande" };

export function analisar(dados, base, { horizonte = 7 } = {}) {
  const hoje = String(dados.hoje).slice(0, 10);
  const mes = hoje.slice(0, 7);
  const mat = Object.fromEntries(base.materiais.map((m) => [m.id, m]));
  const cat = Object.fromEntries(base.categorias.map((c) => [c.id, c]));
  const farm = Object.fromEntries(base.farmacias.map((f) => [f.id, f]));
  const perfil = Object.fromEntries((dados.perfis || []).map((p) => [p.farmacia_id, p]));
  const verificado = Object.fromEntries((dados.verificados || []).map((v) => [v.chave, v]));

  // ---- série por farmácia × material (quantidades somadas por dia) ----
  const pares = new Map();
  for (const [f, m, d, q, c] of dados.movimentos || []) {
    if (!farm[f] || !mat[m]) continue;
    const k = `${f}|${m}`;
    if (!pares.has(k)) pares.set(k, { farmacia_id: f, material_id: m, dias: new Map(), custo: 0 });
    const p = pares.get(k);
    const dia = String(d).slice(0, 10);
    p.dias.set(dia, (p.dias.get(dia) || 0) + Number(q));
    p.custo += Number(q) * Number(c);
  }

  const previsoes = [];
  for (const p of pares.values()) {
    const ent = [...p.dias.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([data, qtd]) => ({ data, qtd }));
    const n = ent.length;
    const primeira = ent[0].data;
    const ultima = ent[n - 1];
    const intervalos = ent.slice(1).map((e, i) => dias(ent[i].data, e.data));
    const base_ = {
      farmacia_id: p.farmacia_id, material_id: p.material_id, reposicoes: n, primeira, ultima: ultima.data,
      qtd_ultima: ultima.qtd, quantidade_tipica: mediana(ent.slice(-6).map((e) => e.qtd)), total: ent.reduce((s, e) => s + e.qtd, 0),
      custo: p.custo, intervalos, entregas: ent,
    };
    const periodo = dias(primeira, ultima.data);
    if (n < MIN_REPOSICOES || periodo < 7) {
      previsoes.push({ ...base_, disponivel: false,
        motivo: n < MIN_REPOSICOES ? `Só ${n} reposição(ões) registrada(s). A previsão aparece a partir de ${MIN_REPOSICOES}.` : "Reposições muito próximas umas das outras para calcular o ritmo." });
      continue;
    }
    // ritmo recente (até as 6 últimas reposições): o que foi recebido antes da última entrega
    // foi gasto entre a primeira e a última dessa janela. Assim o cálculo acompanha mudanças.
    const janela = ent.slice(-6);
    const consumido = janela.slice(0, -1).reduce((s, e) => s + e.qtd, 0);
    const taxa = consumido / Math.max(1, dias(janela[0].data, ultima.data)); // unidades por dia
    const intervalo = mediana(intervalos.slice(-5));
    let duracao = taxa > 0 ? ultima.qtd / taxa : intervalo;
    duracao = Math.max(2, Math.min(duracao, intervalo * 3));
    const proxima = somaDias(ultima.data, Math.round(duracao));
    const faltam = dias(hoje, proxima);
    const status = faltam < -Math.max(7, intervalo * 0.5) ? "passou" : faltam <= horizonte ? "em_breve" : "ok";
    previsoes.push({ ...base_, disponivel: true, taxa_dia: taxa, consumo_mes: taxa * 30, intervalo_medio: intervalo,
      duracao: Math.round(duracao), proxima, faltam, status });
  }

  // ---- sugestão de envio por farmácia ----
  const pendentesPorFarm = {};
  for (const s of dados.pendentes || []) (pendentesPorFarm[s.farmacia_id] ||= []).push(s);
  const sugestoes = {};
  for (const p of previsoes) {
    if (!p.disponivel || p.status === "ok" || !mat[p.material_id]?.ativo) continue;
    if (dias(p.ultima, hoje) < 2) continue;
    (sugestoes[p.farmacia_id] ||= []).push({
      material_id: p.material_id, quantidade: Math.max(1, Math.round(p.quantidade_tipica)), proxima: p.proxima, faltam: p.faltam,
      motivo: p.faltam < 0 ? `A última reposição (${fmtN(p.qtd_ultima)} em ${dataCurta(p.ultima)}) já deve ter acabado.`
        : p.faltam === 0 ? "Deve acabar hoje." : `Deve acabar em ${p.faltam} dia(s).`,
    });
  }
  const envios = Object.keys({ ...sugestoes, ...pendentesPorFarm }).filter((f) => farm[f]).map((f) => ({
    farmacia_id: f, farmacia: farm[f].nome,
    pedidos: pendentesPorFarm[f] || [],
    sugeridos: (sugestoes[f] || []).sort((a, b) => a.faltam - b.faltam),
  })).sort((a, b) => (b.pedidos.length - a.pedidos.length) || (Math.min(...a.sugeridos.map((s) => s.faltam), 99) - Math.min(...b.sugeridos.map((s) => s.faltam), 99)));

  // ---- compra sugerida para a central (próximos 30 dias) ----
  const ritmoMat = {};
  for (const p of previsoes) if (p.disponivel) ritmoMat[p.material_id] = (ritmoMat[p.material_id] || 0) + p.taxa_dia;
  const compras = base.materiais.filter((m) => m.ativo && m.controla_estoque).map((m) => {
    const ritmo = ritmoMat[m.id] || 0;
    const saldo = Number(m.estoque_central || 0);
    const minimo = Number(m.estoque_minimo || 0);
    const demanda = ritmo * 30;
    const comprar = Math.max(0, Math.ceil(demanda + minimo - saldo));
    return { material_id: m.id, saldo, minimo, demanda_30: demanda, dias_estoque: ritmo > 0 ? Math.floor(saldo / ritmo) : null,
      comprar, custo_estimado: comprar * Number(m.custo_unitario || 0), sem_ritmo: ritmo === 0 };
  }).filter((c) => c.comprar > 0 || (c.dias_estoque != null && c.dias_estoque <= 15))
    .sort((a, b) => (a.dias_estoque ?? 9999) - (b.dias_estoque ?? 9999));

  // ---- alertas ----
  const alertas = [];
  const add = (a) => alertas.push({ ...a, verificado: verificado[a.chave] || null });

  // A) farmácia gastando bem acima do próprio normal (últimos 30 dias × média dos 6 meses anteriores)
  const porFarm = {};
  for (const [f, m, d, q, c] of dados.movimentos || []) {
    if (!farm[f]) continue;
    const idade = dias(d, hoje);
    const x = (porFarm[f] ||= { recente: 0, antes: 0, primeira: d, catRecente: {}, catAntes: {} });
    if (d < x.primeira) x.primeira = d;
    const valor = Number(q) * Number(c);
    const cNome = cat[mat[m]?.categoria_id]?.nome || "Outros";
    if (idade >= 0 && idade < 30) { x.recente += valor; x.catRecente[cNome] = (x.catRecente[cNome] || 0) + valor; }
    else if (idade >= 30 && idade < 210) { x.antes += valor; x.catAntes[cNome] = (x.catAntes[cNome] || 0) + valor; }
  }
  for (const [f, x] of Object.entries(porFarm)) {
    const historico = dias(x.primeira, hoje);
    if (historico < 90 || x.antes <= 0) continue;
    const mesesAntes = Math.min(6, (historico - 30) / 30);
    const media = x.antes / mesesAntes;
    if (x.recente > media * 1.5 && x.recente - media >= 30) {
      const destaque = Object.entries(x.catRecente).map(([n, v]) => [n, v - (x.catAntes[n] || 0) / mesesAntes]).sort((a, b) => b[1] - a[1])[0];
      add({
        chave: `proprio:${f}:${mes}`, tipo: "proprio", farmacia_id: f, gravidade: x.recente > media * 2 ? "atencao" : "observar",
        titulo: "Gasto com materiais acima do normal da própria farmácia",
        explicacao: `Nos últimos 30 dias recebeu ${fmtR(x.recente)} em materiais. A média por mês nos ${Math.round(mesesAntes)} meses anteriores foi ${fmtR(media)} (${Math.round((x.recente / media - 1) * 100)}% a mais).`
          + (destaque && destaque[1] > 0 ? ` O aumento veio principalmente de ${destaque[0]}.` : ""),
        numeros: { recente: x.recente, media },
      });
    }
  }

  // B) consumo bem acima de farmácias parecidas (mesmo porte; por funcionário quando informado)
  const porMat = {};
  for (const p of previsoes) if (p.disponivel) (porMat[p.material_id] ||= []).push(p);
  for (const [m, lista] of Object.entries(porMat)) {
    for (const p of lista) {
      const pf = perfil[p.farmacia_id];
      if (!pf?.porte) continue;
      let grupo = lista.filter((o) => o !== p && perfil[o.farmacia_id]?.porte === pf.porte);
      const mesmoMov = grupo.filter((o) => perfil[o.farmacia_id]?.movimento === pf.movimento);
      if (pf.movimento && mesmoMov.length >= 2) grupo = mesmoMov;
      if (grupo.length < 2) continue;
      const porFunc = pf.funcionarios && grupo.every((o) => perfil[o.farmacia_id]?.funcionarios);
      const norm = (o) => o.consumo_mes / (porFunc ? perfil[o.farmacia_id].funcionarios : 1);
      const ref = mediana(grupo.map(norm));
      const meu = norm(p);
      if (!ref || meu <= ref * 1.6) continue;
      const un = mat[m].unidade;
      add({
        chave: `parecidos:${p.farmacia_id}:${m}:${mes}`, tipo: "parecidos", farmacia_id: p.farmacia_id, material_id: m,
        gravidade: meu > ref * 2.5 ? "atencao" : "observar",
        titulo: `${mat[m].nome}: consumo acima das farmácias parecidas`,
        explicacao: `Usa cerca de ${fmtN(meu)} ${un} por mês${porFunc ? " por funcionário" : ""}. Farmácias de porte ${PORTE[pf.porte]}`
          + `${grupo === mesmoMov ? " e movimento parecido" : ""} (${grupo.length}) usam ${fmtN(ref)}${porFunc ? " por funcionário" : ""} (mediana).`,
        numeros: { meu, referencia: ref, comparadas: grupo.length },
      });
    }
  }

  // C) reposição bem antes do que costuma durar
  for (const p of previsoes) {
    if (!p.disponivel || p.reposicoes < 4) continue;
    const ultimoInt = p.intervalos[p.intervalos.length - 1];
    const normal = mediana(p.intervalos.slice(0, -1));
    if (!normal || normal < 6 || ultimoInt >= normal * 0.5) continue;
    if (dias(p.ultima, hoje) > 45) continue;
    add({
      chave: `antecipada:${p.farmacia_id}:${p.material_id}:${p.ultima}`, tipo: "antecipada", farmacia_id: p.farmacia_id, material_id: p.material_id,
      gravidade: "observar",
      titulo: `${mat[p.material_id].nome}: reposição antes do esperado`,
      explicacao: `Recebeu de novo ${ultimoInt} dia(s) depois da reposição anterior. Normalmente dura cerca de ${Math.round(normal)} dias.`,
      numeros: { ultimo: ultimoInt, normal },
    });
  }
  alertas.sort((a, b) => (!!a.verificado - !!b.verificado) || ((b.gravidade === "atencao") - (a.gravidade === "atencao")));

  const semPerfil = base.farmacias.filter((f) => !perfil[f.id]?.porte);
  return { hoje, previsoes, envios, compras, alertas, semPerfil, perfil };
}

function dataCurta(d) {
  const [, m, dia] = String(d).slice(0, 10).split("-");
  return `${dia}/${m}`;
}
