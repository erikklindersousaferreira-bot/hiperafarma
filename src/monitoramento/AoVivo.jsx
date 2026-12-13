// Ao vivo: imagem real da webcam + o que a IA está vendo, desenhado por cima no navegador.
// Cada camada (caixas, números, roupas, trilhas) liga/desliga sem pedir nada de novo ao motor.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, Bloqueado, tokenAtual, wsUrl } from "./motorApi";
import { K, CORES_ROUPA, botao, corCliente, fonteMono, num, rotulo } from "./estilo";
import Icone from "./Icone";

const CAMADAS = [
  { id: "caixas", label: "Caixas" },
  { id: "numeros", label: "Números" },
  { id: "roupas", label: "Roupas" },
  { id: "trilhas", label: "Trilhas" },
];
const TIPO_EVENTO = {
  novo: { txt: "entrou na imagem", cor: K.verde },
  perdido: { txt: "sumiu da imagem", cor: K.textoTer },
  recuperado: { txt: "reconhecido de novo", cor: K.azulClaro },
  inconclusivo: { txt: "inconclusivo", cor: K.amarelo },
  encerrado: { txt: "rastreamento encerrado", cor: K.textoTer },
};

export default function AoVivo({ onBloqueado }) {
  const canvas = useRef(null);
  const ws = useRef(null);
  const meta = useRef(null);
  const ultimaImagem = useRef(null);
  const [cameras, setCameras] = useState([]);
  const [camera, setCamera] = useState(0);
  const [status, setStatus] = useState(null);
  const [quadro, setQuadro] = useState(null);           // meta do último quadro (para a lateral)
  const [eventos, setEventos] = useState([]);
  const [conexao, setConexao] = useState("desconectado");
  const [modo, setModo] = useState("ia");               // ia | original
  const [camadas, setCamadas] = useState({ caixas: true, numeros: true, roupas: true, trilhas: true });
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
      setStatus(s);
      if (s.camera != null) setCamera(s.camera);
      else if (c.cameras[0]) setCamera(c.cameras[0].indice);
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
    for (const p of m.pessoas) {
      const cor = corCliente(p.cliente);
      const [x1, y1, x2, y2] = [p.caixa[0] * W, p.caixa[1] * H, p.caixa[2] * W, p.caixa[3] * H];
      if (cm.trilhas && p.trilha?.length > 1) {
        ctx.strokeStyle = cor; ctx.globalAlpha = 0.7; ctx.lineWidth = 2 * esc; ctx.beginPath();
        p.trilha.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)));
        ctx.stroke(); ctx.globalAlpha = 1;
      }
      if (cm.caixas) {
        ctx.strokeStyle = cor; ctx.lineWidth = 2 * esc; ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      }
      const linhas = [];
      if (cm.numeros) linhas.push(`Cliente ${num(p.cliente)}`);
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
          <select value={camera} onChange={(e) => setCamera(Number(e.target.value))} disabled={estado !== "parado"} aria-label="Câmera"
            style={{ height: 34, borderRadius: 8, border: `1px solid ${K.linhaForte}`, padding: "0 10px", fontFamily: "inherit", fontSize: 13, background: K.branco, minWidth: 190 }}>
            {cameras.length === 0 ? <option value={0}>Nenhuma câmera encontrada</option> : null}
            {cameras.map((c) => <option key={c.indice} value={c.indice}>{c.nome} · {c.resolucao}</option>)}
          </select>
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
              <span style={{ width: 4, height: 28, borderRadius: 2, background: corCliente(p.cliente) }} />
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", fontWeight: 700, fontSize: 13 }}>Cliente {num(p.cliente)}</span>
                <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: K.textoSec }}>
                  <Amostra cor={p.camisa} /> {p.camisa || "?"} <Amostra cor={p.calca} /> {p.calca || "?"}
                  {p.recuperacoes ? <span title="Vezes que a IA reconheceu de novo depois de sumir"> · ↺{p.recuperacoes}</span> : null}
                </span>
              </span>
              <span style={{ fontSize: 12, color: K.textoSec, fontFamily: fonteMono }}>{fmtSeg(p.na_imagem_s)}</span>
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
                  {e.cliente ? <strong>Cliente {num(e.cliente)} </strong> : null}{tp.txt}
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

function fmtSeg(s) {
  if (s == null) return "—";
  const m = Math.floor(s / 60);
  return m ? `${m}min ${Math.floor(s % 60)}s` : `${Math.floor(s)}s`;
}
