// Zonas: desenha em cima da foto da câmera onde fica a porta, o caixa, o balcão etc.
// Coordenadas guardadas de 0 a 1 (valem pra qualquer resolução). A foto fica só na memória do navegador.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, Bloqueado } from "./motorApi";
import { K, TIPOS_ZONA, botao, cartao, rotulo, CORES_ROUPA } from "./estilo";
import Icone from "./Icone";

const ORDEM_TIPOS = ["porta", "porta_area", "caixa", "atendimento", "fila", "balcao", "ignorar"];
const limitar = (v) => Math.min(1, Math.max(0, v));
const novoId = () => `z${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export default function Zonas({ onBloqueado }) {
  const palco = useRef(null);
  const [camera, setCamera] = useState("0");
  const [zonas, setZonas] = useState([]);
  const [salvas, setSalvas] = useState("[]");
  const [sel, setSel] = useState(null);
  const [desenho, setDesenho] = useState(null);         // { tipo, pontos }
  const [mouse, setMouse] = useState(null);
  const [foto, setFoto] = useState(null);
  const [fotoAviso, setFotoAviso] = useState("");
  const [prop, setProp] = useState(16 / 9);
  const [msg, setMsg] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const arrasto = useRef(null);
  const pegou = useRef(false);          // evita que o clique no fim de um arrasto desmarque a zona
  const ultimoToque = useRef({ chave: "", t: 0 });

  const tratar = useCallback((e) => {
    if (e instanceof Bloqueado) onBloqueado();
    else setMsg({ erro: true, texto: e.message });
  }, [onBloqueado]);

  const carregarFoto = useCallback(async () => {
    try {
      const b = await api.quadro();
      const url = URL.createObjectURL(b);
      setFoto((ant) => { if (ant) URL.revokeObjectURL(ant); return url; });
      setFotoAviso("");
    } catch (e) {
      if (e instanceof Bloqueado) onBloqueado();
      else setFotoAviso(e.message);
    }
  }, [onBloqueado]);

  useEffect(() => {
    (async () => {
      try {
        const s = await api.status();
        const cam = s.camera ?? "0";
        setCamera(cam);
        const r = await api.zonas(cam);
        setZonas(r.zonas);
        setSalvas(JSON.stringify(r.zonas));
      } catch (e) { tratar(e); }
      carregarFoto();
    })();
  }, [tratar, carregarFoto]);
  useEffect(() => () => { if (foto) URL.revokeObjectURL(foto); }, [foto]);

  const alterado = JSON.stringify(zonas) !== salvas;
  const zonaSel = zonas.find((z) => z.id === sel) || null;
  const mudar = (id, f) => setZonas((l) => l.map((z) => (z.id === id ? { ...z, ...f(z) } : z)));

  // ---- coordenadas -------------------------------------------------------------
  const ponto = (ev) => {
    const r = palco.current.getBoundingClientRect();
    return [limitar((ev.clientX - r.left) / r.width), limitar((ev.clientY - r.top) / r.height)];
  };
  const distPx = (a, b) => {
    const r = palco.current.getBoundingClientRect();
    return Math.hypot((a[0] - b[0]) * r.width, (a[1] - b[1]) * r.height);
  };

  // ---- desenho de zona nova -------------------------------------------------------
  const comecar = (tipo) => { setSel(null); setDesenho({ tipo, pontos: [] }); setMsg(null); };
  const concluir = useCallback((d = desenho) => {
    if (!d) return;
    const precisa = d.tipo === "porta" ? 2 : 3;
    if (d.pontos.length < precisa) { setDesenho(null); return; }
    const t = TIPOS_ZONA[d.tipo];
    setZonas((l) => {
      const n = l.filter((z) => z.tipo === d.tipo).length + 1;
      const z = { id: novoId(), tipo: d.tipo, nome: n > 1 ? `${t.label.split(" ")[0]} ${n}` : t.label.split(" ")[0], cor: t.cor, pontos: d.pontos, lado_dentro: 1, ativa: true };
      setSel(z.id);
      return [...l, z];
    });
    setDesenho(null);
  }, [desenho]);

  useEffect(() => {
    if (!desenho) return undefined;
    const tecla = (e) => {
      if (e.key === "Escape") setDesenho(null);
      else if (e.key === "Enter") concluir();
      else if (e.key === "Backspace") { e.preventDefault(); setDesenho((d) => ({ ...d, pontos: d.pontos.slice(0, -1) })); }
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [desenho, concluir]);

  const cliquePalco = (ev) => {
    if (pegou.current) { pegou.current = false; return; }
    if (!desenho) { if (ev.target === ev.currentTarget || ev.target.dataset?.fundo) setSel(null); return; }
    const p = ponto(ev);
    const pts = desenho.pontos;
    if (pts.length && distPx(p, pts[pts.length - 1]) < 4) return;             // clique duplo
    if (desenho.tipo !== "porta" && pts.length >= 3 && distPx(p, pts[0]) < 14) { concluir(); return; }
    const novo = { ...desenho, pontos: [...pts, p] };
    if (desenho.tipo === "porta" && novo.pontos.length === 2) concluir(novo);
    else setDesenho(novo);
  };

  // ---- arrastar pontos / zona inteira ----------------------------------------------
  const pegar = (ev, info) => {
    ev.stopPropagation();
    ev.preventDefault();
    pegou.current = true;
    if (info.tipo === "ponto") {                       // dois toques rápidos no mesmo canto: apaga
      const chave = `${info.id}:${info.indice}`;
      const agora = Date.now();
      if (ultimoToque.current.chave === chave && agora - ultimoToque.current.t < 380) {
        ultimoToque.current = { chave: "", t: 0 };
        const z = zonas.find((x) => x.id === info.id);
        if (z) removerPonto(z, info.indice);
        return;
      }
      ultimoToque.current = { chave, t: agora };
    }
    palco.current.setPointerCapture(ev.pointerId);
    arrasto.current = { ...info, inicio: ponto(ev), originais: zonas.find((z) => z.id === info.id).pontos };
  };
  const mover = (ev) => {
    if (desenho) { setMouse(ponto(ev)); return; }
    const a = arrasto.current;
    if (!a) return;
    const p = ponto(ev);
    if (a.tipo === "ponto") {
      mudar(a.id, (z) => ({ pontos: z.pontos.map((q, i) => (i === a.indice ? p : q)) }));
    } else {
      let dx = p[0] - a.inicio[0], dy = p[1] - a.inicio[1];
      const xs = a.originais.map((q) => q[0]), ys = a.originais.map((q) => q[1]);
      dx = Math.min(Math.max(dx, -Math.min(...xs)), 1 - Math.max(...xs));
      dy = Math.min(Math.max(dy, -Math.min(...ys)), 1 - Math.max(...ys));
      mudar(a.id, () => ({ pontos: a.originais.map(([x, y]) => [x + dx, y + dy]) }));
    }
  };
  const soltar = () => { arrasto.current = null; };

  const inserirPonto = (ev, z, i) => {
    const a = z.pontos[i], b = z.pontos[(i + 1) % z.pontos.length];
    const meio = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const pontos = [...z.pontos.slice(0, i + 1), meio, ...z.pontos.slice(i + 1)];
    mudar(z.id, () => ({ pontos }));
    ev.stopPropagation(); ev.preventDefault();
    pegou.current = true;
    palco.current.setPointerCapture(ev.pointerId);
    arrasto.current = { tipo: "ponto", id: z.id, indice: i + 1, inicio: ponto(ev), originais: pontos };
  };
  const removerPonto = (z, i) => {
    if (z.tipo === "porta" || z.pontos.length <= 3) return;
    mudar(z.id, () => ({ pontos: z.pontos.filter((_, j) => j !== i) }));
  };

  // ---- salvar ------------------------------------------------------------------------
  const salvar = async () => {
    setSalvando(true); setMsg(null);
    try {
      const r = await api.salvarZonas(camera, zonas);
      setZonas(r.zonas);
      setSalvas(JSON.stringify(r.zonas));
      setMsg({ texto: "Zonas salvas. Já estão valendo no Ao vivo." });
    } catch (e) { tratar(e); }
    setSalvando(false);
  };
  const descartar = () => { setZonas(JSON.parse(salvas)); setSel(null); setDesenho(null); };

  const temPorta = zonas.some((z) => (z.tipo === "porta" || z.tipo === "porta_area") && z.ativa);
  const temCaixa = zonas.some((z) => z.tipo === "caixa" && z.ativa);

  return (
    <div className="mi-zonas" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 330px", gap: 16, alignItems: "start" }}>
      <style>{`@media (max-width: 1100px) { .mi-zonas { grid-template-columns: minmax(0,1fr) !important; } }`}</style>
      <section style={{ minWidth: 0 }}>
        {/* Ferramentas */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10, alignItems: "center" }}>
          {ORDEM_TIPOS.map((t) => (
            <button key={t} type="button" title={TIPOS_ZONA[t].dica} onClick={() => comecar(t)} aria-pressed={desenho?.tipo === t}
              style={{ ...botao(desenho?.tipo === t ? "primario" : "secundario"), height: 32 }}>
              <span style={{ width: 9, height: 9, borderRadius: t === "porta" ? 1 : 3, background: TIPOS_ZONA[t].cor, transform: t === "porta" ? "scaleY(0.35)" : "none" }} />
              {TIPOS_ZONA[t].label}
            </button>
          ))}
          <button type="button" onClick={carregarFoto} style={{ ...botao(), height: 32, marginLeft: "auto" }} title="Pegar uma foto nova da câmera">
            <Icone nome="camera" tamanho={13} /> Atualizar foto
          </button>
        </div>

        {/* Dica do modo atual */}
        <div style={{ minHeight: 22, fontSize: 13, color: K.textoSec, marginBottom: 8 }}>
          {desenho ? (
            desenho.tipo === "porta"
              ? <>Clique em <b>dois pontos</b> para traçar a linha da porta (de um batente ao outro, no chão). <b>Esc</b> cancela.</>
              : <>Clique nos cantos da área. Para fechar, clique no <b>primeiro ponto</b> ou aperte <b>Enter</b>. <b>Backspace</b> apaga o último, <b>Esc</b> cancela.
                {desenho.pontos.length >= 3 ? <button type="button" onClick={() => concluir()} style={{ ...botao("primario"), height: 26, marginLeft: 10 }}>Concluir</button> : null}</>
          ) : zonaSel ? (
            <>Arraste os pontos para ajustar ou arraste a zona para mover.{zonaSel.tipo !== "porta" ? " Clique nos pontinhos do meio das bordas para criar um canto; dois cliques num canto apaga." : " A seta mostra o lado de dentro da loja."}</>
          ) : "Escolha um tipo acima e desenhe em cima da imagem. Clique numa zona para editar."}
        </div>

        {/* Palco */}
        <div
          ref={palco}
          onClick={cliquePalco}
          onPointerMove={mover}
          onPointerUp={soltar}
          onPointerLeave={() => setMouse(null)}
          style={{ position: "relative", aspectRatio: String(prop), background: K.tela, borderRadius: 10, overflow: "hidden", border: `1px solid ${K.telaLinha}`, cursor: desenho ? "crosshair" : "default", touchAction: "none", userSelect: "none" }}
        >
          {foto ? (
            <img src={foto} alt="Foto atual da câmera" data-fundo="1" draggable={false}
              onLoad={(e) => setProp(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "fill", pointerEvents: "none" }} />
          ) : (
            <div data-fundo="1" style={{ position: "absolute", inset: 0, backgroundImage: "linear-gradient(#1E293B 1px, transparent 1px), linear-gradient(90deg, #1E293B 1px, transparent 1px)", backgroundSize: "10% 10%", display: "grid", placeItems: "center" }}>
              <p style={{ color: "#94A3B8", fontSize: 13, textAlign: "center", maxWidth: 360, padding: 16, pointerEvents: "none" }}>
                {fotoAviso || "Carregando a foto da câmera…"}
              </p>
            </div>
          )}

          <svg viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible" }}>
            {zonas.map((z) => (
              <FormaZona key={z.id} z={z} prop={prop} selecionada={z.id === sel} desenhando={!!desenho}
                onPegar={(ev) => { if (desenho) return; setSel(z.id); pegar(ev, { tipo: "zona", id: z.id }); }} />
            ))}
            {desenho && desenho.pontos.length ? (
              <polyline
                points={[...desenho.pontos, ...(mouse ? [mouse] : [])].map((p) => p.join(",")).join(" ")}
                fill={desenho.tipo === "porta" ? "none" : `${TIPOS_ZONA[desenho.tipo].cor}33`}
                stroke={TIPOS_ZONA[desenho.tipo].cor} strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
            ) : null}
          </svg>

          {/* rótulos */}
          {zonas.map((z) => <Rotulo key={z.id} z={z} prop={prop} />)}

          {/* pontos do desenho em andamento */}
          {desenho ? desenho.pontos.map((p, i) => (
            <Alca key={i} p={p} cor={TIPOS_ZONA[desenho.tipo].cor} grande={i === 0 && desenho.tipo !== "porta" && desenho.pontos.length >= 3} />
          )) : null}

          {/* alças da zona selecionada */}
          {zonaSel && !desenho ? (
            <>
              {zonaSel.tipo !== "porta" ? zonaSel.pontos.map((a, i) => {
                const b = zonaSel.pontos[(i + 1) % zonaSel.pontos.length];
                return <Alca key={`m${i}`} p={[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]} cor={zonaSel.cor} meio onPointerDown={(ev) => inserirPonto(ev, zonaSel, i)} />;
              }) : null}
              {zonaSel.pontos.map((p, i) => (
                <Alca key={i} p={p} cor={zonaSel.cor}
                  onPointerDown={(ev) => pegar(ev, { tipo: "ponto", id: zonaSel.id, indice: i })} />
              ))}
            </>
          ) : null}
        </div>

        {/* Avisos de configuração */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", marginTop: 10, fontSize: 12.5, color: K.textoSec }}>
          <Check ok={temPorta} texto={temPorta ? "Porta marcada: entradas e saídas contando" : "Sem porta: entradas e saídas não são contadas"} />
          <Check ok={temCaixa} texto={temCaixa ? "Caixa marcado" : "Sem caixa: não dá pra saber quem passou no caixa"} />
        </div>
      </section>

      {/* Lateral */}
      <aside style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12, minWidth: 0 }}>
        <div style={cartao}>
          <div style={{ padding: "12px 14px", borderBottom: `1px solid ${K.linha}`, display: "flex", alignItems: "center", gap: 8 }}>
            <span style={rotulo}>Zonas desta câmera</span>
            {alterado ? <span style={{ marginLeft: "auto", fontSize: 11, fontWeight: 700, color: "#92400E", background: "#FEF3C7", borderRadius: 5, padding: "2px 6px" }}>Não salvo</span> : null}
          </div>
          {zonas.length === 0 ? <p style={{ margin: 0, padding: "14px", fontSize: 13, color: K.textoTer }}>Nenhuma zona ainda. Comece pela <b>Porta</b> e pelo <b>Caixa</b>.</p> : null}
          <ul style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: 360, overflowY: "auto" }}>
            {zonas.map((z) => (
              <li key={z.id} onClick={() => !desenho && setSel(z.id)} style={{
                padding: "10px 14px", borderBottom: `1px solid ${K.fundo}`, cursor: "pointer",
                background: z.id === sel ? "#F1F5FE" : "transparent", opacity: z.ativa ? 1 : 0.55,
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <label title="Cor" style={{ position: "relative", width: 16, height: 16, borderRadius: 4, background: z.cor, flex: "none", cursor: "pointer", border: "1px solid rgba(0,0,0,0.15)" }}>
                    <input type="color" value={z.cor} onChange={(e) => mudar(z.id, () => ({ cor: e.target.value }))} style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }} aria-label="Cor da zona" />
                  </label>
                  <input value={z.nome} maxLength={40} onChange={(e) => mudar(z.id, () => ({ nome: e.target.value }))} aria-label="Nome da zona"
                    style={{ flex: 1, minWidth: 0, height: 28, border: `1px solid ${z.id === sel ? K.linhaForte : "transparent"}`, background: "transparent", borderRadius: 6, padding: "0 6px", fontFamily: "inherit", fontSize: 13, fontWeight: 600, color: K.texto }} />
                  <BotaoIcone nome={z.ativa ? "olho" : "olhoFechado"} titulo={z.ativa ? "Desligar zona" : "Ligar zona"} onClick={() => mudar(z.id, (o) => ({ ativa: !o.ativa }))} />
                  {z.tipo === "porta" ? <BotaoIcone nome="inverter" titulo="Inverter o lado de dentro" onClick={() => mudar(z.id, (o) => ({ lado_dentro: -o.lado_dentro }))} /> : null}
                  <BotaoIcone nome="lixo" titulo="Apagar zona" perigo onClick={() => { setZonas((l) => l.filter((x) => x.id !== z.id)); if (sel === z.id) setSel(null); }} />
                </div>
                <div style={{ fontSize: 11.5, color: K.textoTer, marginTop: 2, paddingLeft: 24 }}>
                  {TIPOS_ZONA[z.tipo]?.label}{z.tipo === "porta" ? " · linha" : ` · ${z.pontos.length} cantos`}
                </div>
              </li>
            ))}
          </ul>
          <div style={{ display: "flex", gap: 8, padding: 12 }}>
            <button type="button" onClick={salvar} disabled={!alterado || salvando} style={{ ...botao("primario", !alterado || salvando), flex: 1, justifyContent: "center" }}>
              <Icone nome="salvar" tamanho={13} /> {salvando ? "Salvando…" : "Salvar zonas"}
            </button>
            <button type="button" onClick={descartar} disabled={!alterado} style={botao("secundario", !alterado)}>Descartar</button>
          </div>
          {msg ? <p role={msg.erro ? "alert" : "status"} style={{ margin: 0, padding: "0 14px 12px", fontSize: 12.5, color: msg.erro ? K.vermelho : K.verde }}>{msg.texto}</p> : null}
        </div>

        <ConfigAtendentes onErro={tratar} />
      </aside>
    </div>
  );
}

function FormaZona({ z, prop, selecionada, desenhando, onPegar }) {
  const cor = z.cor || TIPOS_ZONA[z.tipo]?.cor || "#888";
  const larg = selecionada ? 3 : 2;
  const estiloAtivo = { opacity: z.ativa ? 1 : 0.4, cursor: desenhando ? "crosshair" : "move", pointerEvents: desenhando ? "none" : "auto" };
  if (z.tipo === "porta") {
    const [a, b] = z.pontos;
    const seta = setaPorta(a, b, z.lado_dentro, prop);
    return (
      <g style={estiloAtivo} onPointerDown={onPegar}>
        <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="transparent" strokeWidth={16} vectorEffect="non-scaling-stroke" />
        <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={cor} strokeWidth={larg + 1} vectorEffect="non-scaling-stroke" />
        <line x1={seta.base[0]} y1={seta.base[1]} x2={seta.ponta[0]} y2={seta.ponta[1]} stroke={cor} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        <polygon points={seta.cabeca.map((p) => p.join(",")).join(" ")} fill={cor} />
      </g>
    );
  }
  const hachura = z.tipo === "ignorar";
  return (
    <polygon style={estiloAtivo} onPointerDown={onPegar}
      points={z.pontos.map((p) => p.join(",")).join(" ")}
      fill={`${cor}${hachura ? "55" : selecionada ? "40" : "2A"}`} stroke={cor} strokeWidth={larg}
      strokeDasharray={hachura ? "5 4" : undefined} vectorEffect="non-scaling-stroke" />
  );
}

// seta no meio da linha da porta apontando para dentro da loja (calculada em pixels, sem distorcer)
export function setaPorta(a, b, lado, prop) {
  const W = 1000 * prop, H = 1000;
  const ax = a[0] * W, ay = a[1] * H, bx = b[0] * W, by = b[1] * H;
  const dx = bx - ax, dy = by - ay;
  const comp = Math.hypot(dx, dy) || 1;
  const nx = (lado * -dy) / comp, ny = (lado * dx) / comp;
  const mx = (ax + bx) / 2, my = (ay + by) / 2;
  const L = 70, C = 22;
  const px = mx + nx * L, py = my + ny * L;
  const tx = dx / comp, ty = dy / comp;
  const n = ([x, y]) => [x / W, y / H];
  return {
    base: n([mx, my]),
    ponta: n([px, py]),
    cabeca: [n([px + nx * C * 0.2, py + ny * C * 0.2]), n([px - nx * C + tx * C * 0.6, py - ny * C + ty * C * 0.6]), n([px - nx * C - tx * C * 0.6, py - ny * C - ty * C * 0.6])],
    rotulo: n([mx + nx * (L + 22), my + ny * (L + 22)]),
  };
}

function Rotulo({ z, prop }) {
  const xs = z.pontos.map((p) => p[0]), ys = z.pontos.map((p) => p[1]);
  const pos = [(Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...ys)];
  return (
    <span style={{
      position: "absolute", left: `${pos[0] * 100}%`, top: `${pos[1] * 100}%`, transform: "translate(-50%, -115%)",
      background: "rgba(11,18,32,0.85)", color: "#fff", fontSize: 11, fontWeight: 700, padding: "2px 7px", borderRadius: 5, whiteSpace: "nowrap",
      borderLeft: `3px solid ${z.cor}`, pointerEvents: "none", opacity: z.ativa ? 1 : 0.5,
    }}>
      {z.nome}{z.tipo === "porta" ? " · seta = dentro" : ""}
    </span>
  );
}

function Alca({ p, cor, meio, grande, onPointerDown }) {
  const t = meio ? 9 : grande ? 16 : 13;
  return (
    <span onPointerDown={onPointerDown} style={{
      position: "absolute", left: `${p[0] * 100}%`, top: `${p[1] * 100}%`, width: t, height: t, marginLeft: -t / 2, marginTop: -t / 2,
      borderRadius: "50%", background: meio ? "rgba(255,255,255,0.65)" : "#fff", border: `2px solid ${cor}`, boxSizing: "border-box",
      cursor: onPointerDown ? (meio ? "copy" : "grab") : "inherit", pointerEvents: onPointerDown ? "auto" : "none", boxShadow: "0 1px 3px rgba(0,0,0,0.4)",
    }} />
  );
}

function BotaoIcone({ nome, titulo, onClick, perigo }) {
  return (
    <button type="button" title={titulo} aria-label={titulo} onClick={(e) => { e.stopPropagation(); onClick(); }} style={{
      width: 28, height: 28, display: "grid", placeItems: "center", border: "none", background: "transparent", borderRadius: 6, cursor: "pointer",
      color: perigo ? K.vermelho : K.textoSec, flex: "none",
    }}><Icone nome={nome} tamanho={15} /></button>
  );
}

function Check({ ok, texto }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 7, height: 7, borderRadius: "50%", background: ok ? K.verde : K.amarelo }} />{texto}
    </span>
  );
}

function ConfigAtendentes({ onErro }) {
  const [c, setC] = useState(null);
  const [orig, setOrig] = useState("");
  const [ok, setOk] = useState(false);
  useEffect(() => {
    api.atendentes().then((r) => { setC(r); setOrig(JSON.stringify([r.uniforme_cores, r.balcao_min_s])); }).catch(onErro);
  }, [onErro]);
  const alterado = useMemo(() => c && JSON.stringify([c.uniforme_cores, c.balcao_min_s]) !== orig, [c, orig]);
  if (!c) return null;
  const alternar = (cor) => {
    setOk(false);
    setC((v) => {
      const tem = v.uniforme_cores.includes(cor);
      if (!tem && v.uniforme_cores.length >= 4) return v;
      return { ...v, uniforme_cores: tem ? v.uniforme_cores.filter((x) => x !== cor) : [...v.uniforme_cores, cor] };
    });
  };
  const salvar = async () => {
    try {
      const r = await api.salvarAtendentes({ uniforme_cores: c.uniforme_cores, balcao_min_s: Number(c.balcao_min_s) || 20 });
      setC(r); setOrig(JSON.stringify([r.uniforme_cores, r.balcao_min_s])); setOk(true);
    } catch (e) { onErro(e); }
  };
  return (
    <div style={{ ...cartao, padding: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Icone nome="cracha" tamanho={15} cor={K.azul} />
        <span style={rotulo}>Como reconhecer atendentes</span>
      </div>
      <p style={{ margin: "0 0 12px", fontSize: 12.5, color: K.textoSec, lineHeight: 1.5 }}>
        Quem for atendente <b>não entra na conta de clientes</b>. A IA usa a cor do uniforme <b>ou</b> o tempo na área do balcão. Dá pra corrigir na mão no Ao vivo.
      </p>
      <p style={{ margin: "0 0 6px", fontSize: 12.5, fontWeight: 600 }}>Cor da camisa do uniforme</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
        {c.cores_disponiveis.map((cor) => {
          const on = c.uniforme_cores.includes(cor);
          return (
            <button key={cor} type="button" aria-pressed={on} onClick={() => alternar(cor)} style={{
              display: "inline-flex", alignItems: "center", gap: 5, height: 26, padding: "0 8px", borderRadius: 13, fontSize: 12, fontFamily: "inherit", cursor: "pointer",
              border: `1px solid ${on ? K.azul : K.linhaForte}`, background: on ? "#E8EEFB" : K.branco, color: on ? K.azul : K.textoSec, fontWeight: on ? 700 : 500,
            }}>
              <span style={{ width: 9, height: 9, borderRadius: "50%", background: CORES_ROUPA[cor], border: "1px solid rgba(0,0,0,0.2)" }} />{cor}
            </button>
          );
        })}
      </div>
      <label style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 12.5, fontWeight: 600, marginBottom: 12 }}>
        Atendente se ficar no balcão por
        <input type="number" min={5} max={600} value={c.balcao_min_s} onChange={(e) => { setOk(false); setC((v) => ({ ...v, balcao_min_s: e.target.value })); }}
          style={{ width: 64, height: 28, border: `1px solid ${K.linhaForte}`, borderRadius: 6, padding: "0 6px", fontFamily: "inherit", fontSize: 13 }} />
        s
      </label>
      <p style={{ margin: "0 0 10px", fontSize: 11.5, color: K.textoTer, lineHeight: 1.45 }}>
        Sem cor escolhida, só o balcão é usado. Evite cores comuns em clientes (preto, cinza) como única regra.
      </p>
      <button type="button" disabled={!alterado} onClick={salvar} style={{ ...botao("primario", !alterado), width: "100%", justifyContent: "center" }}>Salvar regra</button>
      {ok ? <p role="status" style={{ margin: "8px 0 0", fontSize: 12.5, color: K.verde }}>Regra salva.</p> : null}
    </div>
  );
}
