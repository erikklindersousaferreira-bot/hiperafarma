// Ao vivo: imagem real da webcam + o que a IA está vendo, desenhado por cima no navegador.
// Cada camada (caixas, números, roupas, trilhas) liga/desliga sem pedir nada de novo ao motor.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, Bloqueado, tokenAtual, wsUrl } from "./motorApi";
import { K, CORES_ROUPA, botao, corCliente, fonteMono, fmtSeg, num, rotulo } from "./estilo";
import Icone from "./Icone";
import { setaPorta } from "./Zonas";
import CameraRede from "./CameraRede";

const CAMADAS = [
  { id: "zonas", label: "Zonas" },
  { id: "caixas", label: "Caixas" },
  { id: "numeros", label: "Números" },
  { id: "roupas", label: "Roupas" },
  { id: "trilhas", label: "Trilhas" },
  { id: "objetos", label: "Bolsas" },
];
const TIPO_EVENTO = {
  novo: { txt: "entrou na imagem", cor: K.verde },
  perdido: { txt: "sumiu da imagem", cor: K.textoTer },
  recuperado: { txt: "reconhecido de novo", cor: K.azulClaro },
  inconclusivo: { txt: "inconclusivo", cor: K.amarelo },
  encerrado: { txt: "rastreamento encerrado", cor: K.textoTer },
  entrada: { txt: "entrou na loja", cor: K.verde },
  saida: { txt: "saiu da loja", cor: K.vermelho },
  chegou_caixa: { txt: "chegou ao caixa", cor: "#16A34A" },
  chegou_atendimento: { txt: "chegou ao atendimento", cor: "#2563EB" },
  chegou_fila: { txt: "entrou na fila", cor: "#7C3AED" },
  atendente: { txt: "é atendente", cor: "#0891B2" },
  atendido: { txt: "foi atendido", cor: "#0891B2" },
  compra: { txt: "compra provável", cor: "#16A34A" },
  verificar: { txt: "saiu com objeto sem passar no caixa", cor: "#B45309" },
};
const COR_ATENDENTE = "#94A3B8";
const nomePessoa = (p) => `${p.atendente ? "Atendente" : "Cliente"} ${num(p.cliente)}`;

export default function AoVivo({ onBloqueado }) {
  const canvas = useRef(null);
  const ws = useRef(null);
  const meta = useRef(null);
  const objetosRecentes = useRef([]);   // segura a caixa da sacola ~1 s pra não piscar na tela
  const ultimaImagem = useRef(null);
  const [cameras, setCameras] = useState([]);
  const [camera, setCamera] = useState("0");
  const [marcas, setMarcas] = useState({});
  const [editando, setEditando] = useState(null);       // null | {} (nova) | câmera de rede
  const [status, setStatus] = useState(null);
  const [quadro, setQuadro] = useState(null);           // meta do último quadro (para a lateral)
  const [eventos, setEventos] = useState([]);
  const [conexao, setConexao] = useState("desconectado");
  const [modo, setModo] = useState("ia");               // ia | original
  const [camadas, setCamadas] = useState({ zonas: true, caixas: true, numeros: true, roupas: true, trilhas: true, objetos: true });
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const opcoes = useRef({ modo, camadas });
  opcoes.current = { modo, camadas };

  const tratar = useCallback((e) => {
    if (e instanceof Bloqueado) onBloqueado();
    else setErro(e.message);
  }, [onBloqueado]);

  // câmeras + estado atual
  const recarregar = useCallback(async () => {
    try {
      const [c, s] = await Promise.all([api.cameras(), api.status()]);
      setCameras(c.cameras);
      setMarcas(c.marcas || {});
      setStatus(s);
      if (s.camera != null) setCamera(String(s.camera));
      else setCamera((atual) => (c.cameras.some((x) => x.chave === atual) ? atual : c.cameras[0]?.chave ?? "0"));
    } catch (e) { tratar(e); }
  }, [tratar]);
  useEffect(() => { recarregar(); }, [recarregar]);

  // desenho: imagem + camadas da IA
  const desenhar = useCallback(() => {
    const cv = canvas.current;
    const img = ultimaImagem.current;
    const m = meta.current;
    if (!cv || !img) return;
    if (cv.width !== img.width || cv.height !== img.height) { cv.width = img.width; cv.height = img.height; }
    const ctx = cv.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const { modo: md, camadas: cm } = opcoes.current;
    if (md !== "ia" || !m?.pessoas) return;
    const W = cv.width, H = cv.height;
    const esc = Math.max(1, W / 960);
    if (cm.zonas && m.zonas?.length) desenharZonas(ctx, m.zonas, W, H, esc);
    if (cm.objetos && m.objetos?.length) {
      ctx.save();
      ctx.strokeStyle = "#F97316"; ctx.lineWidth = 2 * esc; ctx.setLineDash([5 * esc, 3 * esc]);
      ctx.font = `700 ${11 * esc}px Inter, sans-serif`;
      for (const o of m.objetos) {
        const [x1, y1, x2, y2] = [o.caixa[0] * W, o.caixa[1] * H, o.caixa[2] * W, o.caixa[3] * H];
        ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
        ctx.fillStyle = "rgba(249,115,22,0.9)";
        const larg = ctx.measureText(o.nome).width + 8 * esc;
        ctx.fillRect(x1, y2, larg, 15 * esc);
        ctx.fillStyle = "#fff"; ctx.fillText(o.nome, x1 + 4 * esc, y2 + 11 * esc);
      }
      ctx.restore();
    }
    for (const p of m.pessoas) {
      const cor = p.atendente ? COR_ATENDENTE : corCliente(p.cliente);
      const [x1, y1, x2, y2] = [p.caixa[0] * W, p.caixa[1] * H, p.caixa[2] * W, p.caixa[3] * H];
      if (cm.trilhas && p.trilha?.length > 1) {
        ctx.strokeStyle = cor; ctx.globalAlpha = 0.7; ctx.lineWidth = 2 * esc; ctx.beginPath();
        p.trilha.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)));
        ctx.stroke(); ctx.globalAlpha = 1;
      }
      if (cm.caixas) {
        ctx.strokeStyle = cor; ctx.lineWidth = 2 * esc;
        if (p.atendente) ctx.setLineDash([6 * esc, 4 * esc]);
        ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
        ctx.setLineDash([]);
      }
      const linhas = [];
      if (cm.numeros) linhas.push(nomePessoa(p));
      if (cm.roupas && (p.camisa || p.calca)) linhas.push(`${p.camisa || "?"} / ${p.calca || "?"}`);
      if (linhas.length) {
        ctx.font = `600 ${12 * esc}px Inter, sans-serif`;
        const lh = 16 * esc;
        const larg = Math.max(...linhas.map((l) => ctx.measureText(l).width)) + 10 * esc;
        const topo = Math.max(0, y1 - lh * linhas.length - 2 * esc);
        ctx.fillStyle = "rgba(11,18,32,0.82)"; ctx.fillRect(x1, topo, larg, lh * linhas.length + 2 * esc);
        ctx.fillStyle = cor; ctx.fillRect(x1, topo, 3 * esc, lh * linhas.length + 2 * esc);
        ctx.fillStyle = "#fff";
        linhas.forEach((l, i) => ctx.fillText(l, x1 + 7 * esc, topo + lh * (i + 1) - 4 * esc));
      }
    }
  }, []);
  useEffect(() => { desenhar(); }, [modo, camadas, desenhar]);

  // WebSocket do vídeo
  const conectar = useCallback(() => {
    if (ws.current) ws.current.close();
    const s = new WebSocket(wsUrl());
    s.binaryType = "blob";
    ws.current = s;
    setConexao("conectando");
    s.onopen = () => { s.send(JSON.stringify({ token: tokenAtual() })); setConexao("conectado"); };
    s.onmessage = async (ev) => {
      if (typeof ev.data === "string") {
        const d = JSON.parse(ev.data);
        if (d.tipo === "bloqueado") { onBloqueado(); return; }
        if (d.tipo === "quadro") {
          const agora = performance.now();
          const novos = (d.objetos || []).map((o) => ({ ...o, visto: agora }));
          const perto = (a, b) => Math.abs(a.caixa[0] - b.caixa[0]) < 0.05 && Math.abs(a.caixa[1] - b.caixa[1]) < 0.05;
          objetosRecentes.current = [...novos, ...objetosRecentes.current.filter((o) => agora - o.visto < 1000 && !novos.some((n) => perto(n, o)))];
          d.objetos = objetosRecentes.current;
          meta.current = d;
          setQuadro(d);
          if (d.eventos?.length) setEventos((l) => [...d.eventos.slice().reverse(), ...l].slice(0, 80));
        } else if (d.tipo === "status") {
          setStatus(d);
          setQuadro(null);
        }
        return;
      }
      try {
        const bmp = await createImageBitmap(ev.data);
        ultimaImagem.current?.close?.();
        ultimaImagem.current = bmp;
        desenhar();
      } catch { /* quadro corrompido: ignora */ }
    };
    s.onclose = (ev) => {
      setConexao("desconectado");
      if (ev.code === 4401) onBloqueado();
    };
  }, [desenhar, onBloqueado]);

  useEffect(() => {
    conectar();
    return () => ws.current?.close();
  }, [conectar]);

  // reconecta o vídeo se cair (motor reiniciou, Wi-Fi não importa: é tudo local)
  useEffect(() => {
    if (conexao !== "desconectado") return;
    const id = setTimeout(conectar, 3000);
    return () => clearTimeout(id);
  }, [conexao, conectar]);

  // estado do motor a cada 3 s (câmera reconectando, erros)
  useEffect(() => {
    const id = setInterval(() => api.status().then(setStatus).catch(tratar), 3000);
    return () => clearInterval(id);
  }, [tratar]);

  const marcar = async (p) => {
    try { await api.marcarPessoa(p.cliente, p.atendente ? "cliente" : "atendente"); } catch (e) { tratar(e); }
  };

  const acao = async (fn) => {
    setOcupado(true); setErro("");
    try { setStatus(await fn()); } catch (e) { tratar(e); }
    setOcupado(false);
  };

  const estado = status?.estado || "parado";
  const rodando = estado === "rodando";
  const pausado = estado === "pausado";
  const pessoas = quadro?.pessoas || [];
  const semImagem = estado === "parado" || !quadro;

  return (
    <div className="mi-grade" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 320px", gap: 16, alignItems: "start" }}>
      <style>{`@media (max-width: 1100px) { .mi-grade { grid-template-columns: minmax(0,1fr) !important; } }`}</style>

      <section style={{ minWidth: 0 }}>
        {/* Barra de controle */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <select value={camera} onChange={(e) => setCamera(e.target.value)} disabled={estado !== "parado"} aria-label="Câmera"
            style={{ height: 34, borderRadius: 8, border: `1px solid ${K.linhaForte}`, padding: "0 10px", fontFamily: "inherit", fontSize: 13, background: K.branco, minWidth: 190, maxWidth: 280 }}>
            {cameras.length === 0 ? <option value="0">Nenhuma câmera encontrada</option> : null}
            {cameras.filter((c) => !c.rede).length ? (
              <optgroup label="Neste computador">
                {cameras.filter((c) => !c.rede).map((c) => <option key={c.chave} value={c.chave}>{c.nome} · {c.resolucao}</option>)}
              </optgroup>
            ) : null}
            {cameras.some((c) => c.rede) ? (
              <optgroup label="Câmeras de segurança (rede)">
                {cameras.filter((c) => c.rede).map((c) => <option key={c.chave} value={c.chave}>{c.nome} · {c.ip}</option>)}
              </optgroup>
            ) : null}
          </select>
          {estado === "parado" ? (
            <>
              {cameras.find((c) => c.chave === camera)?.rede ? (
                <button type="button" onClick={() => setEditando(cameras.find((c) => c.chave === camera))} style={botao()} title="Editar câmera de rede">Editar</button>
              ) : null}
              <button type="button" onClick={() => setEditando({})} style={botao()} title="Ligar uma câmera de segurança (Yoosee, NVR, câmera IP)">
                <Icone nome="camera" tamanho={13} /> + Câmera de segurança
              </button>
            </>
          ) : null}
          {estado === "parado" ? (
            <button type="button" disabled={ocupado || cameras.length === 0} onClick={() => acao(() => api.iniciar(camera))} style={botao("primario", ocupado || cameras.length === 0)}>
              <Icone nome="play" tamanho={13} /> Iniciar
            </button>
          ) : (
            <>
              {rodando ? (
                <button type="button" disabled={ocupado} onClick={() => acao(api.pausar)} style={botao("secundario", ocupado)}><Icone nome="pausa" tamanho={13} /> Pausar IA</button>
              ) : (
                <button type="button" disabled={ocupado} onClick={() => acao(api.retomar)} style={botao("primario", ocupado)}><Icone nome="play" tamanho={13} /> Retomar IA</button>
              )}
              <button type="button" disabled={ocupado} onClick={() => acao(api.encerrar)} style={botao("perigo", ocupado)}><Icone nome="parar" tamanho={13} /> Encerrar</button>
            </>
          )}
          {estado === "parado" ? (
            <button type="button" onClick={recarregar} style={botao()} title="Procurar câmeras de novo"><Icone nome="atualizar" tamanho={13} /></button>
          ) : null}

          <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <div role="group" aria-label="Visualização" style={{ display: "inline-flex", border: `1px solid ${K.linhaForte}`, borderRadius: 8, overflow: "hidden" }}>
              {[["original", "Original"], ["ia", "Com IA"]].map(([id, l]) => (
                <button key={id} type="button" aria-pressed={modo === id} onClick={() => setModo(id)} style={{
                  height: 32, padding: "0 12px", border: "none", fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer",
                  background: modo === id ? K.azul : K.branco, color: modo === id ? K.branco : K.textoSec,
                }}>{l}</button>
              ))}
            </div>
            {modo === "ia" ? CAMADAS.map((c) => (
              <label key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, color: K.textoSec, cursor: "pointer", userSelect: "none" }}>
                <input type="checkbox" checked={camadas[c.id]} onChange={(e) => setCamadas((v) => ({ ...v, [c.id]: e.target.checked }))} style={{ accentColor: K.azul }} />
                {c.label}
              </label>
            )) : null}
          </div>
        </div>

        {editando ? (
          <CameraRede
            camera={editando.id ? editando : null}
            marcas={marcas}
            onFechar={() => setEditando(null)}
            onSalvo={async (c) => { setEditando(null); await recarregar(); if (c?.chave) setCamera(c.chave); }}
            onBloqueado={onBloqueado}
          />
        ) : null}

        {/* Contadores */}
        {quadro?.contadores ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <Contador t="Entradas" v={quadro.contadores.entradas} />
            <Contador t="Saídas" v={quadro.contadores.saidas} />
            <Contador t="Na loja" v={quadro.contadores.clientes_na_loja} destaque />
            <Contador t="No caixa" v={quadro.contadores.no_caixa_agora} />
            <Contador t="Passaram no caixa" v={quadro.contadores.passaram_caixa} />
            <Contador t="Atendentes" v={quadro.contadores.atendentes_na_imagem} />
            <Contador t="Compras prováveis" v={quadro.contadores.compras_provaveis} destaque />
            {!quadro.zonas?.length ? <span style={{ alignSelf: "center", fontSize: 12.5, color: "#92400E" }}>Sem zonas: marque a porta e o caixa na aba Zonas.</span> : null}
          </div>
        ) : null}

        {/* Vídeo */}
        <div style={{ position: "relative", background: K.tela, borderRadius: 10, overflow: "hidden", aspectRatio: quadro ? `${quadro.largura} / ${quadro.altura}` : "16 / 9", border: `1px solid ${K.telaLinha}` }}>
          <canvas ref={canvas} style={{ display: semImagem ? "none" : "block", width: "100%", height: "100%" }} aria-label="Imagem da câmera" />
          {semImagem ? (
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#94A3B8", fontSize: 14, textAlign: "center", padding: 20 }}>
              <div>
                <Icone nome="camera" tamanho={28} cor="#475569" />
                <p style={{ margin: "10px 0 0" }}>
                  {estado === "parado" ? "Escolha a câmera e clique em Iniciar." : status?.camera_status === "reconectando" ? "Câmera reconectando…" : "Abrindo a câmera…"}
                </p>
                {status?.camera_erro ? <p style={{ margin: "6px 0 0", color: "#FCA5A5", fontSize: 13 }}>{status.camera_erro}</p> : null}
              </div>
            </div>
          ) : null}
          {pausado && !semImagem ? (
            <span style={{ position: "absolute", top: 10, left: 10, background: "rgba(245,168,0,0.95)", color: K.texto, fontSize: 12, fontWeight: 700, borderRadius: 6, padding: "3px 8px" }}>IA pausada — imagem original</span>
          ) : null}
        </div>

        {/* Barra de estado */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 18px", marginTop: 10, fontSize: 12, color: K.textoSec, fontFamily: fonteMono }}>
          <Ponto ok={conexao === "conectado"} texto={`painel ${conexao}`} />
          <Ponto ok={status?.camera_status === "ao_vivo"} alerta={status?.camera_status === "reconectando"} texto={`câmera ${(status?.camera_status || "parada").replace("_", " ")}`} />
          <Ponto ok={rodando} alerta={pausado} texto={`IA ${estado}`} />
          <span>câmera {quadro?.fps_camera ?? status?.fps_camera ?? 0} fps</span>
          <span>IA {quadro?.fps_ia ?? status?.fps_ia ?? 0} fps</span>
          <span>{status?.resolucao || "—"}</span>
          <span>atraso {quadro?.latencia_ms ?? status?.latencia_ms ?? 0} ms</span>
          <span>{status?.modelo} · {status?.processador_ia}</span>
        </div>
        {erro ? <p role="alert" style={{ margin: "10px 0 0", color: K.vermelho, fontSize: 13 }}>{erro}</p> : null}
      </section>

      {/* Lateral */}
      <aside style={{ background: K.branco, border: `1px solid ${K.linha}`, borderRadius: 10, minWidth: 0 }}>
        <div style={{ padding: "14px 16px", borderBottom: `1px solid ${K.linha}`, display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
          <span style={rotulo}>Na imagem agora</span>
          <span style={{ fontSize: 22, fontWeight: 800, color: K.azul, fontVariantNumeric: "tabular-nums" }}>{rodando ? pessoas.length : "—"}</span>
        </div>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: 300, overflowY: "auto" }}>
          {rodando && pessoas.length === 0 ? <li style={{ padding: "14px 16px", fontSize: 13, color: K.textoTer }}>Ninguém na imagem.</li> : null}
          {pessoas.map((p) => (
            <li key={p.cliente} style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", gap: 10, alignItems: "center", padding: "10px 16px", borderBottom: `1px solid ${K.fundo}` }}>
              <span style={{ width: 4, height: 28, borderRadius: 2, background: p.atendente ? COR_ATENDENTE : corCliente(p.cliente) }} />
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13 }}>
                  {nomePessoa(p)}
                  {p.na_loja ? <Etiqueta cor={K.verde}>na loja</Etiqueta> : null}
                  {p.atendido ? <Etiqueta cor="#0891B2">atendido</Etiqueta> : null}
                  {p.objeto ? <Etiqueta cor="#F97316">{p.objeto}</Etiqueta> : null}
                  {(p.zonas || []).map((z) => <Etiqueta key={z} cor={K.azulClaro}>{z}</Etiqueta>)}
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: K.textoSec }}>
                  <Amostra cor={p.camisa} /> {p.camisa || "?"} <Amostra cor={p.calca} /> {p.calca || "?"}
                  {p.recuperacoes ? <span title="Vezes que a IA reconheceu de novo depois de sumir"> · ↺{p.recuperacoes}</span> : null}
                </span>
              </span>
              <span style={{ display: "grid", justifyItems: "end", gap: 3 }}>
                <span style={{ fontSize: 12, color: K.textoSec, fontFamily: fonteMono }}>{fmtSeg(p.na_imagem_s)}</span>
                <button type="button" onClick={() => marcar(p)} title={p.atendente ? `Atendente por: ${p.motivo_atendente || "regra"}. Clique para tratar como cliente.` : "Marcar esta pessoa como atendente"}
                  style={{ fontSize: 11, height: 22, padding: "0 7px", borderRadius: 6, border: `1px solid ${K.linhaForte}`, background: K.branco, color: K.textoSec, cursor: "pointer", fontFamily: "inherit", display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Icone nome="cracha" tamanho={11} /> {p.atendente ? "É cliente" : "É atendente"}
                </button>
              </span>
            </li>
          ))}
        </ul>
        <div style={{ padding: "14px 16px 8px", borderTop: `1px solid ${K.linha}` }}>
          <span style={rotulo}>Últimos eventos</span>
        </div>
        <ul style={{ listStyle: "none", margin: 0, padding: "0 0 8px", maxHeight: 320, overflowY: "auto" }}>
          {eventos.length === 0 ? <li style={{ padding: "4px 16px 10px", fontSize: 13, color: K.textoTer }}>Nada ainda.</li> : null}
          {eventos.map((e, i) => {
            const tp = TIPO_EVENTO[e.tipo] || { txt: e.tipo, cor: K.textoTer };
            return (
              <li key={`${e.t}-${i}`} style={{ display: "grid", gridTemplateColumns: "64px 1fr", gap: 6, padding: "6px 16px", fontSize: 12.5 }}>
                <span style={{ color: K.textoTer, fontFamily: fonteMono }}>{new Date(e.t * 1000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).slice(0, 8)}</span>
                <span>
                  <span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: tp.cor, marginRight: 6, verticalAlign: 1 }} />
                  {e.cliente ? <strong>{num(e.cliente)} </strong> : null}{tp.txt}
                  {e.detalhe ? <span style={{ display: "block", color: K.textoTer, marginLeft: 12 }}>{e.detalhe}</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}

function Ponto({ ok, alerta, texto }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 7, height: 7, borderRadius: "50%", background: ok ? K.verde : alerta ? K.amarelo : K.textoTer }} />
      {texto}
    </span>
  );
}

function Amostra({ cor }) {
  return <span style={{ width: 10, height: 10, borderRadius: 3, background: CORES_ROUPA[cor] || "#E5E7EB", border: "1px solid rgba(0,0,0,0.15)", display: "inline-block" }} />;
}

function Contador({ t, v, destaque }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: "5px 10px", borderRadius: 8, background: K.branco, border: `1px solid ${destaque ? K.amarelo : K.linha}` }}>
      <span style={{ fontSize: 11.5, color: K.textoSec }}>{t}</span>
      <b style={{ fontSize: 15, color: K.azul, fontVariantNumeric: "tabular-nums" }}>{v ?? 0}</b>
    </span>
  );
}

function Etiqueta({ cor, children }) {
  return <span style={{ fontSize: 10.5, fontWeight: 700, color: cor, border: `1px solid ${cor}55`, borderRadius: 4, padding: "0 4px", lineHeight: "15px" }}>{children}</span>;
}

function desenharZonas(ctx, zonas, W, H, esc) {
  ctx.save();
  ctx.font = `700 ${11 * esc}px Inter, sans-serif`;
  for (const z of zonas) {
    const cor = z.cor || "#888";
    const pts = z.pontos.map(([x, y]) => [x * W, y * H]);
    if (z.tipo === "porta") {
      ctx.strokeStyle = cor; ctx.lineWidth = 3 * esc;
      ctx.beginPath(); ctx.moveTo(...pts[0]); ctx.lineTo(...pts[1]); ctx.stroke();
      const s = setaPorta(z.pontos[0], z.pontos[1], z.lado_dentro, W / H);
      ctx.lineWidth = 2 * esc; ctx.beginPath(); ctx.moveTo(s.base[0] * W, s.base[1] * H); ctx.lineTo(s.ponta[0] * W, s.ponta[1] * H); ctx.stroke();
      ctx.fillStyle = cor; ctx.beginPath(); s.cabeca.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H))); ctx.fill();
    } else {
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath();
      ctx.globalAlpha = z.tipo === "ignorar" ? 0.3 : 0.14; ctx.fillStyle = cor; ctx.fill();
      ctx.globalAlpha = 0.9; ctx.strokeStyle = cor; ctx.lineWidth = 1.5 * esc;
      if (z.tipo === "ignorar") ctx.setLineDash([5 * esc, 4 * esc]);
      ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const tx = Math.min(...xs) + 4 * esc, ty = Math.min(...ys) - 5 * esc;
    ctx.fillStyle = "rgba(11,18,32,0.75)";
    const larg = ctx.measureText(z.nome).width + 8 * esc;
    ctx.fillRect(tx - 4 * esc, ty - 12 * esc, larg, 16 * esc);
    ctx.fillStyle = "#fff"; ctx.fillText(z.nome, tx, ty);
  }
  ctx.restore();
}
