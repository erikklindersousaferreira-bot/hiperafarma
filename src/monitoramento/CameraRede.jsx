// Cadastro de câmera de segurança pela rede (Yoosee, NVR/DVR, câmera IP).
// A senha vai só para o motor no próprio notebook e nunca volta para a tela.
import { useState } from "react";
import { api, Bloqueado } from "./motorApi";
import { K, botao, cartao, rotulo } from "./estilo";
import Icone from "./Icone";

const DICAS = {
  yoosee: [
    "Câmera e notebook no mesmo Wi-Fi. Porta: deixe 554.",
    "IP: no app Yoosee, abra a câmera → Configurações → Rede (ou veja na lista de aparelhos do roteador). Ou clique em Procurar na rede.",
    "Usuário: admin (sempre).",
    "Senha: NÃO é a senha da sua conta Yoosee. No app: abra a câmera → engrenagem → Conexão NVR → deixe “Ativar a conexão” ligado → Alterar senha. Use só letras e números.",
    "Se der erro de caminho, o teste procura sozinho o caminho certo.",
  ],
  intelbras: [
    "Use o IP do NVR/DVR (no aparelho: Menu → Rede) e o mesmo usuário/senha de quando você entra no NVR (normalmente usuário admin). Porta: 554.",
    "Canal = número da câmera no NVR (a câmera da porta, por exemplo 1).",
  ],
  hikvision: [
    "Use o IP do NVR/DVR e o mesmo usuário/senha do aparelho.",
    "Canal = número da câmera no NVR.",
  ],
  xm: ["Use o IP do aparelho e o mesmo usuário/senha do app iCSee/XMEye. Canal = número da câmera."],
  outro: ["Procure no manual ou no site da marca o “endereço RTSP”. Digite aqui só a parte depois da porta, ex.: /live/ch0"],
};

export default function CameraRede({ camera, marcas, onFechar, onSalvo, onBloqueado }) {
  const [f, setF] = useState(() => camera
    ? { nome: camera.nome, marca: camera.marca, ip: camera.ip, porta: camera.porta, usuario: camera.usuario, senha: "", canal: camera.canal, fluxo: camera.fluxo, caminho: camera.caminho || "", transporte: camera.transporte || "tcp", recorte: camera.recorte || "inteira" }
    : { nome: "", marca: "yoosee", ip: "", porta: 554, usuario: "admin", senha: "", canal: 1, fluxo: "principal", caminho: "", transporte: "tcp", recorte: "inteira" });
  const [teste, setTeste] = useState(null);        // {ok, resolucao | erro}
  const [achadas, setAchadas] = useState(null);
  const [ocupado, setOcupado] = useState("");
  const [erro, setErro] = useState("");
  const m = marcas[f.marca] || {};

  const mudar = (k, v) => { setF((o) => ({ ...o, [k]: v })); setTeste(null); setErro(""); };
  const trocarMarca = (marca) => {
    const nova = marcas[marca] || {};
    setF((o) => ({ ...o, marca, porta: nova.porta || 554, usuario: o.usuario || nova.usuario || "admin" }));
    setTeste(null);
  };
  const tratar = (e) => { if (e instanceof Bloqueado) onBloqueado(); else setErro(e.message); };

  const corpo = () => ({ ...f, porta: Number(f.porta) || 554, canal: Number(f.canal) || 1 });

  const procurar = async () => {
    setOcupado("procurar"); setErro("");
    try { setAchadas((await api.procurarCameras()).encontradas); } catch (e) { tratar(e); }
    setOcupado("");
  };
  const testar = async () => {
    setOcupado("testar"); setErro(""); setTeste(null);
    try {
      const r = await api.testarCameraRede({ ...corpo(), id: camera?.id });
      if (r.sugestao) setF((o) => ({ ...o, ...r.sugestao }));   // achou o caminho certo: já preenche
      setTeste(r);
    } catch (e) { tratar(e); }
    setOcupado("");
  };
  const salvar = async () => {
    setOcupado("salvar"); setErro("");
    try { onSalvo(await api.salvarCameraRede(corpo(), camera?.id)); } catch (e) { tratar(e); }
    setOcupado("");
  };
  const remover = async () => {
    setOcupado("remover"); setErro("");
    try { await api.removerCameraRede(camera.id); onSalvo(null); } catch (e) { tratar(e); }
    setOcupado("");
  };

  const campo = { height: 34, border: `1px solid ${K.linhaForte}`, borderRadius: 8, padding: "0 10px", fontFamily: "inherit", fontSize: 13, background: K.branco, width: "100%", boxSizing: "border-box" };
  const podeTestar = f.ip && (f.marca !== "outro" || f.caminho);

  return (
    <div style={{ ...cartao, padding: 16, marginBottom: 12, borderColor: "#C9D6F2" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
        <Icone nome="camera" tamanho={16} cor={K.azul} />
        <b style={{ fontSize: 14 }}>{camera ? "Editar câmera de segurança" : "Ligar câmera de segurança"}</b>
        <span style={{ fontSize: 12, color: K.textoTer }}>a imagem vem direto da rede da loja pro notebook, nada vai pra internet</span>
        <button type="button" onClick={onFechar} style={{ ...botao(), marginLeft: "auto", height: 28 }}>Fechar</button>
      </div>

      <div className="mi-cr" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10 }}>
        <style>{`@media (max-width: 900px) { .mi-cr { grid-template-columns: repeat(2, minmax(0,1fr)) !important; } }`}</style>
        <Campo rotulo="Marca / tipo" largo>
          <select value={f.marca} onChange={(e) => trocarMarca(e.target.value)} style={campo}>
            {Object.entries(marcas).map(([k, v]) => <option key={k} value={k}>{v.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Nome (ex.: Porta, Caixa)">
          <input value={f.nome} maxLength={40} onChange={(e) => mudar("nome", e.target.value)} placeholder="Câmera da porta" style={campo} />
        </Campo>
        <Campo rotulo="Qualidade">
          <select value={f.fluxo} onChange={(e) => mudar("fluxo", e.target.value)} disabled={f.marca === "outro"} style={campo}>
            <option value="principal">Principal (HD)</option>
            <option value="leve">Leve (mais rápida)</option>
          </select>
        </Campo>
        <Campo rotulo="Parte da imagem (câmera de 2 lentes)">
          <select value={f.recorte} onChange={(e) => setF((o) => ({ ...o, recorte: e.target.value }))} style={campo}>
            <option value="inteira">Imagem inteira</option>
            <option value="cima">Só a de cima</option>
            <option value="baixo">Só a de baixo</option>
            <option value="esquerda">Só a da esquerda</option>
            <option value="direita">Só a da direita</option>
          </select>
        </Campo>

        <Campo rotulo="IP da câmera / NVR">
          <input value={f.ip} onChange={(e) => mudar("ip", e.target.value.trim())} placeholder="192.168.0.25" inputMode="decimal" style={campo} />
        </Campo>
        <Campo rotulo="Porta">
          <input type="number" value={f.porta} onChange={(e) => mudar("porta", e.target.value)} style={campo} />
        </Campo>
        <Campo rotulo="Usuário">
          <input value={f.usuario} onChange={(e) => mudar("usuario", e.target.value)} autoComplete="off" style={campo} />
        </Campo>
        <Campo rotulo="Senha da câmera">
          <input type="password" value={f.senha} onChange={(e) => mudar("senha", e.target.value)} autoComplete="new-password"
            placeholder={camera ? "em branco = manter a atual" : ""} style={campo} />
        </Campo>

        {m.canal ? (
          <Campo rotulo="Canal no NVR">
            <input type="number" min={1} max={64} value={f.canal} onChange={(e) => mudar("canal", e.target.value)} style={campo} />
          </Campo>
        ) : null}
        {f.marca === "outro" ? (
          <Campo rotulo="Caminho do vídeo" largo>
            <input value={f.caminho} onChange={(e) => mudar("caminho", e.target.value)} placeholder="/live/ch0" style={campo} />
          </Campo>
        ) : null}
      </div>

      {/* Procurar */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        <button type="button" onClick={procurar} disabled={!!ocupado} style={botao("secundario", !!ocupado)}>
          <Icone nome="atualizar" tamanho={13} /> {ocupado === "procurar" ? "Procurando…" : "Procurar câmeras na rede"}
        </button>
        {achadas && achadas.length === 0 ? <span style={{ fontSize: 12.5, color: K.textoSec }}>Nenhum aparelho com vídeo encontrado. Confira se a câmera está no mesmo Wi-Fi.</span> : null}
        {(achadas || []).map((a) => (
          <button key={a.ip} type="button" onClick={() => mudar("ip", a.ip)} style={{
            height: 28, padding: "0 10px", borderRadius: 14, fontSize: 12.5, fontFamily: "inherit", cursor: "pointer",
            border: `1px solid ${f.ip === a.ip ? K.azul : K.linhaForte}`, background: f.ip === a.ip ? "#E8EEFB" : K.branco, color: f.ip === a.ip ? K.azul : K.texto,
          }}>{a.ip}</button>
        ))}
      </div>

      {/* Dicas */}
      <div style={{ marginTop: 12, background: K.fundo, borderRadius: 8, padding: "10px 12px" }}>
        <span style={rotulo}>Onde achar cada coisa</span>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12.5, color: K.textoSec, lineHeight: 1.6 }}>
          {(DICAS[f.marca] || []).map((d) => <li key={d}>{d}</li>)}
          <li>Para contar entradas, o ideal é a câmera <b>de cima</b>, olhando a porta, mostrando o chão.</li>
        </ul>
      </div>

      {/* Resultado */}
      {teste ? (
        <p role="status" style={{ margin: "12px 0 0", fontSize: 13, color: teste.ok ? K.verde : K.vermelho, display: "flex", gap: 6, alignItems: "flex-start" }}>
          <Icone nome={teste.ok ? "atividade" : "alerta"} tamanho={14} />
          {teste.ok ? (teste.aviso ? `Conectou! Imagem ${teste.resolucao}. ${teste.aviso}` : `Conectou! Imagem ${teste.resolucao}. Agora é só salvar.`) : teste.erro}
        </p>
      ) : null}
      {teste?.detalhes?.length ? (
        <details style={{ marginTop: 8 }}>
          <summary style={{ fontSize: 12.5, color: K.textoSec, cursor: "pointer" }}>Detalhes técnicos (sem senha)</summary>
          <table style={{ marginTop: 6, borderCollapse: "collapse", fontSize: 11.5, fontFamily: "monospace", width: "100%" }}>
            <tbody>
              {teste.detalhes.map((d, i) => (
                <tr key={i} style={{ borderBottom: `1px solid ${K.fundo}` }}>
                  <td style={{ padding: "3px 6px", wordBreak: "break-all" }}>{d.caminho}</td>
                  <td style={{ padding: "3px 6px", whiteSpace: "nowrap" }}>{d.etapa}</td>
                  <td style={{ padding: "3px 6px", wordBreak: "break-word" }}>{d.resposta || d.codigo}</td>
                  <td style={{ padding: "3px 6px" }}>{d.servidor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
      {erro ? <p role="alert" style={{ margin: "12px 0 0", fontSize: 13, color: K.vermelho }}>{erro}</p> : null}

      <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
        <button type="button" onClick={testar} disabled={!podeTestar || !!ocupado} style={botao("secundario", !podeTestar || !!ocupado)}>
          {ocupado === "testar" ? "Testando (pode levar até 2 min)…" : "Testar conexão"}
        </button>
        <button type="button" onClick={salvar} disabled={!podeTestar || !!ocupado} style={botao("primario", !podeTestar || !!ocupado)}>
          <Icone nome="salvar" tamanho={13} /> {ocupado === "salvar" ? "Salvando…" : "Salvar câmera"}
        </button>
        {camera ? (
          <button type="button" onClick={remover} disabled={!!ocupado} style={{ ...botao("perigo", !!ocupado), marginLeft: "auto" }}>
            <Icone nome="lixo" tamanho={13} /> Remover
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Campo({ rotulo: r, largo, children }) {
  return (
    <label style={{ display: "grid", gap: 4, gridColumn: largo ? "span 2" : undefined, minWidth: 0 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: K.textoSec }}>{r}</span>
      {children}
    </label>
  );
}
