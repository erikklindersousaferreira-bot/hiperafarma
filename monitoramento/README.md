# Monitoramento Inteligente — Beta (Etapas 1 a 6)

Módulo experimental do sistema de solicitação da Hiperafarma. Nesta fase:

- **Acesso privado**: só a conta `admin`, só no seu computador e com uma **segunda senha** própria.
- **Câmera real**: a webcam do notebook aparece ao vivo no painel.
- **IA de pessoas**: cada pessoa recebe um número temporário (Cliente #001, #002…), seguido enquanto anda, vira ou fica escondida por alguns segundos.

- **Zonas**: você desenha na imagem a **porta** (linha), o **caixa**, o **atendimento**, a **fila**, o **balcão** e áreas para **ignorar**.
- **Entradas e saídas** só quando a pessoa atravessa a linha da porta; **tempo na loja**, **passou no caixa** e tempos no caixa/atendimento/fila.
- **Atendentes fora da conta**: cor do uniforme **ou** tempo atrás do balcão (e correção na mão).
- **Visão geral** do dia e **Histórico de visitas** com linha do tempo.

Ainda **não** tem (próxima etapa): sacolas/objetos e estimativa de conversão (venda).

---

## Como funciona

```
 Navegador (painel do sistema)            Notebook (motor de IA, só local)
 ┌──────────────────────────┐   http/ws   ┌───────────────────────────────────────┐
 │ aba Monitoramento (Beta) │ ──────────▶ │ FastAPI 127.0.0.1:8765                │
 │  - desbloqueio (senha)   │ ◀────────── │  câmera → YOLOX → rastreador → painel │
 │  - Ao vivo, Diagnóstico  │  vídeo JPEG │  SQLite local (só eventos, 7 dias)    │
 └──────────────────────────┘  + caixas   └───────────────────────────────────────┘
          │  (pedidos, depósito: Supabase, sem mudança nenhuma)
```

- **A imagem nunca sai do notebook.** O motor escuta só em `127.0.0.1`; o navegador busca o vídeo direto no computador. Nada vai pra Vercel, Supabase ou serviço externo.
- **O site continua independente.** Se o motor estiver desligado ou travar, só a aba Monitoramento mostra aviso. Pedidos, depósito e o resto seguem normais.
- **Na Vercel o módulo não existe.** O arquivo `.env` do projeto tem `VITE_MONITORAMENTO=0`, e com isso o código do módulo nem entra no site publicado. Só liga no seu notebook, pelo `.env.local`.

## Segurança

| O quê | Como |
|---|---|
| Quem vê a aba | Conta `admin` + `VITE_MONITORAMENTO=1` no `.env.local` (só no seu notebook) |
| Segunda senha | Definida pelo terminal (`trocar-senha.bat`). Guardada só como hash PBKDF2-SHA256 (600 mil iterações) em `dados/seguranca.json` |
| Quem valida | O próprio motor (backend local). Sem senha, toda rota e o vídeo respondem 401 |
| Tentativas erradas | 5 erros travam por 1 min; cada nova trava dobra (até 30 min). Vale mesmo reiniciando o motor |
| Inatividade | Bloqueia sozinho após 15 min sem mexer no painel (e no máximo 12 h por sessão) |
| Acesso de outro site | O motor só aceita os endereços de `origens_permitidas` (seu painel local e o site oficial) |
| Desligar o módulo | `dados/config.json` → `"modulo_ativo": false` e reiniciar o motor |
| Privacidade | Sem gravação de vídeo, sem foto, sem reconhecimento facial. A aparência usada é só a cor da roupa (tronco e pernas, a cabeça é descartada) e some quando o rastreamento termina |

> **Aviso importante sobre o sistema de solicitação (já existia antes deste módulo):** o login das farmácias confere a senha direto na tabela `farmacias` pela chave pública do Supabase, e a senha fica em texto puro. Qualquer pessoa com a chave do site (que é pública) consegue ler essa tabela. Isso **não** afeta o Monitoramento (que tem a própria senha no notebook), mas precisa ser corrigido antes de levar o sistema para mais farmácias. Não mexi nisso para não mudar o que está funcionando — dá para fazer numa etapa separada.

## Instalação (uma vez)

1. Instale o **Python 3.12** em https://www.python.org/downloads/ — marque **"Add python.exe to PATH"**.
2. Na pasta do projeto, crie o arquivo `.env.local` (não vai pro GitHub):
   ```
   VITE_MONITORAMENTO=1
   VITE_MONITORAMENTO_USUARIOS=admin
   ```
3. Dê dois cliques em `monitoramento\iniciar-motor.bat`. Na primeira vez ele:
   - cria o ambiente do Python e instala as bibliotecas (alguns minutos);
   - baixa os modelos de IA e confere a assinatura (SHA-256);
   - pede para você **criar a senha** do módulo (mín. 10 caracteres).

## Uso no dia a dia

1. `monitoramento\iniciar-motor.bat` → deixe a janela aberta.
2. Na pasta do projeto: `npm run dev` → abra http://localhost:5173 e entre como `admin`.
3. Menu **Monitoramento Inteligente** → senha → **Ao vivo** → escolha a câmera → **Iniciar**.

- **Original / Com IA**: mostra a imagem pura ou com as marcações.
- **Caixas, Números, Roupas, Trilhas**: liga e desliga cada marcação.
- **Pausar IA**: a câmera continua, a IA para (economiza processador).
- **Encerrar**: solta a câmera.
- **Contadores** em cima do vídeo: entradas, saídas, na loja, no caixa, passaram no caixa, atendentes.
- **É atendente / É cliente** (lista ao lado): corrige na hora se a IA errou.
- **Diagnóstico**: FPS, tempo da IA, CPU, memória, contadores do rastreamento, erros e o registro dos últimos eventos.

### Câmera de segurança (Yoosee, NVR/DVR, câmera IP)

No **Ao vivo** → **+ Câmera de segurança**: escolha a marca, digite o IP (ou **Procurar câmeras na rede**), usuário e senha da câmera → **Testar conexão** → **Salvar**. Ela aparece na lista de câmeras; cada câmera tem as próprias zonas.

- A câmera precisa estar na **mesma rede** (Wi-Fi/roteador) do notebook. Só são aceitos IPs da rede local.
- A senha da câmera fica só em `monitoramento\dados\cameras_rede.json` neste computador (fora do git) e nunca é mostrada no painel.
- Se ficar lento, troque a **Qualidade** para **Leve**.
- **Yoosee**: usuário `admin` e a senha de *Conexão NVR* no app (use só letras, números e `_ . -`). Essas câmeras recusam o pedido de vídeo padrão (400 Bad Request); o teste percebe e usa o **leitor próprio** (`motor/rtsp_proprio.py`), que fala com elas do jeito que aceitam.
- Para contar entradas direito, a câmera tem que ver a porta **de cima**, mostrando o chão por onde a pessoa passa.

### Marcar as zonas (aba Zonas — faça uma vez por câmera)

Com a câmera ligada no Ao vivo, abra **Zonas** (a foto da câmera aparece de fundo):

1. **Porta** → clique nos **dois batentes, no chão**, um pouco para dentro da loja. A **seta** mostra o lado de dentro; se estiver ao contrário, clique em **inverter** na lista.
2. **Caixa** → clique nos cantos do chão em frente ao caixa (onde o cliente fica pagando). Feche clicando no 1º ponto ou **Enter**.
3. **Balcão (atendentes)** → a área **atrás** do balcão, onde só funcionário fica.
4. Opcional: **Atendimento**, **Fila**, **Ignorar** (TV, cartaz com gente, vidro da rua, espelho).
5. **Salvar zonas** — vale na hora, sem reiniciar.

Dicas: a IA usa o **pé** da pessoa (base da caixa), então marque o **chão**. Arraste pontos para ajustar, arraste a zona para mover, clique nos pontinhos do meio das bordas para criar um canto, dois cliques rápidos num canto apagam.

**Atendentes** (mesma aba, à direita): escolha a cor da camisa do uniforme (opcional) e quantos segundos atrás do balcão bastam (padrão 20 s). Atendente não abre visita e não entra em nenhum número.

Trocar a senha: `monitoramento\trocar-senha.bat` (derruba quem estiver com o módulo aberto).

## O que a IA faz nesta fase

- **Detecção**: YOLOX (Megvii, **Apache-2.0**) rodando no processador com ONNX Runtime. O modelo é escolhido sozinho: `yolox_tiny` em computador com 6+ núcleos, `yolox_nano` abaixo disso. Dá para forçar em `dados/config.json` → `"modelo"`.
- **Rastreamento**: previsão de movimento (filtro de Kalman) + sobreposição das caixas + cor da roupa, no estilo ByteTrack/BoT-SORT.
- **Número só para quem é de verdade**: precisa aparecer em 3 quadros seguidos para ganhar número (evita "fantasmas").
- **Sumiu e voltou**: fica "perdida" por até 8 s. Se reaparece em lugar plausível com roupa parecida, recupera o mesmo número.
- **Na dúvida, não chuta**: se a roupa bate com mais de uma pessoa perdida (ex.: duas camisas iguais), registra **inconclusivo** e dá um número novo.
- "Sumiu da imagem" **não** quer dizer "saiu da loja": saída só conta atravessando a linha da porta.

### Área da porta (quando a porta fica na beirada da imagem)

Na aba **Zonas** → **Área da porta**: marque a faixa da beirada por onde a pessoa **aparece** ao entrar (e some ao sair). Quem aparece ali e vai pra dentro da loja (fica 1 s fora da área) = **entrada**; quem estava lá dentro e some **dentro dessa área** = **saída**. Quem só passa na calçada/vidro sem entrar não conta. Dá pra usar junto com a linha da porta (não conta dobrado).

### Compra provável (estimativa, nunca "venda confirmada")

| Sinal na visita concluída | Resultado |
|---|---|
| Passou pelo menos 5 s no caixa, ou ficou 2 s perto de um atendente | **Compra provável** |
| + saiu com bolsa/sacola que não tinha ao entrar | Compra provável (motivo mostra a sacola) |
| Saiu com bolsa/sacola nova **sem** passar no caixa nem ser atendido | **Conferir** |
| Nenhum sinal | **Sem sinal** |

A sacola vem do modelo genérico (classes "bolsa" e "mala"), com um **olhar de perto**: o modelo maior (`yolox_s`) roda só no recorte de cada cliente (um por vez, a cada 0,6 s), onde a sacola fica grande o bastante pra ser vista. Ainda **não** pega caixinha de remédio na mão. Para isso será preciso treinar um modelo com fotos da loja. Os tempos mínimos ficam em `dados/config.json` (`venda_caixa_min_s`, `interacao_min_s`, `confianca_objeto`).

### Visitas (regras, sem chute)

| Situação | Como fica |
|---|---|
| Atravessou a porta pra dentro e depois pra fora | **Concluída** (tempo na loja = saída − entrada) |
| Entrou e ainda está lá | **Em andamento** |
| Entrou e o rastreamento se perdeu antes da porta | **Inconclusiva** — "rastreamento perdido antes da saída" |
| Saiu pela porta sem entrada registrada (ex.: ganhou número novo lá dentro) | Conta a **saída**, visita **inconclusiva** |
| Encerrou o monitoramento com gente dentro | **Inconclusiva** — nada é inventado |
| Ficou balançando em cima da linha | Não conta (margem de tolerância + 3 s entre travessias iguais) |
| Encostou na borda do caixa | Só conta depois de 0,6 s dentro; sai depois de 1 s fora |

Permanência média/mediana usa **só visitas concluídas**. Tempos de caixa/atendimento/fila somam todas as passagens da visita.

## Testes

`monitoramento\rodar-testes.bat` roda 47 testes automáticos:

- **Rastreamento**: pessoa andando ganha um número só; duas pessoas se cruzando mantêm os números; escondida por 2 s recupera; virar de costas mantém; duas roupas iguais viram inconclusivo; ruído de 1 quadro é descartado; quem sai é encerrado.
- **Segurança**: hash, trava por tentativas (inclusive depois de reiniciar), bloqueio por inatividade, troca de senha derruba sessões.
- **API**: tudo nega sem senha, origem estranha bloqueada, WebSocket exige senha, módulo desativado, zonas validadas (ponto fora da imagem, porta sem 2 pontos, tipo inválido), regra de atendentes, datas.
- **Zonas e visitas**: visita completa com caixa (tempos certos), balançar na linha não conta, borda do caixa não pisca, sumiu = inconclusiva, saída sem entrada = inconclusiva, atendente pelo balcão e pelo uniforme fora da conta, correção manual.

Para comparar mudanças no rastreador com um vídeo seu gravado:
`.venv\Scripts\python -m testes.testar_video seu_video.mp4 --saida anotado.mp4`

### Roteiro de teste com a webcam (você, na frente do notebook)

| Teste | Esperado |
|---|---|
| Entrar na imagem e andar de um lado pro outro | Um número só |
| Virar de costas e voltar | Mesmo número |
| Sair da imagem e voltar em menos de 8 s | Mesmo número ("reconhecido de novo") |
| Sair e voltar depois de 10 s | Número novo (o anterior foi encerrado) |
| Tampar a câmera por 3 s | Câmera continua; a pessoa vira "perdida" e volta |
| Tirar o cabo / desligar a webcam | "Câmera reconectando…", volta sozinha |
| Duas pessoas com a mesma cor de camisa se cruzando | Mantém os números ou marca inconclusivo — nunca trocar sem aviso |
| Fechar o motor com o site aberto | Aba mostra "motor desligado"; pedidos funcionando normal |
| Errar a senha 5 vezes | Trava por 1 min |
| Ficar 15 min sem mexer | Módulo bloqueia e pede a senha de novo |
| Marcar uma "porta" no meio da imagem e atravessar | +1 entrada; voltar = +1 saída; visita concluída no Histórico |
| Ficar em cima da linha mexendo o corpo | Não conta nada |
| Entrar, sair da imagem sem cruzar a linha | Visita inconclusiva (depois de 8 s) |
| Marcar um "balcão" e ficar lá 20 s | Vira **Atendente** (caixa tracejada cinza) |
| Clicar em **É cliente** num atendente | Volta a ser cliente na hora |

## Licenças (pensando em vender)

| Peça | Licença | Uso comercial |
|---|---|---|
| YOLOX (modelos) | Apache-2.0 | Liberado |
| ONNX Runtime | MIT | Liberado |
| OpenCV | Apache-2.0 | Liberado |
| FastAPI / Uvicorn | MIT / BSD | Liberado |
| NumPy, SciPy, psutil | BSD | Liberado |

Ultralytics YOLO (AGPL-3.0) **não** foi usado, de propósito.

## Arquivos

```
monitoramento/
  iniciar-motor.bat      liga o motor (prepara tudo na 1ª vez)
  trocar-senha.bat       cria/troca a senha do módulo
  rodar-testes.bat       testes automáticos
  motor/
    app.py               API local + vídeo ao vivo (WebSocket)
    seguranca.py         senha (hash), travas, sessões
    camera.py            webcam ou câmera de rede, com reconexão
    cameras_rede.py      cadastro de câmeras de segurança (RTSP), teste e busca na rede
    rtsp_proprio.py      leitor RTSP próprio (Yoosee e outras que o FFmpeg não abre)
    detector.py          YOLOX via ONNX Runtime
    aparencia.py         cor de camisa/calça (sem rosto)
    rastreador.py        números temporários, recuperação, inconclusivos
    zonas.py             porta (linha) e áreas, com tolerância de borda
    analise.py           visitas, atendentes, tempos e contadores
    pipeline.py          liga câmera → IA → zonas/visitas → painel
    banco.py             SQLite local (unidade, dispositivo, câmera, sessões, eventos, zonas, visitas)
  dados/                 (criada sozinha, fora do git) config, hash da senha, banco
  modelos/               (baixados sozinhos, fora do git)
src/monitoramento/       telas do painel (Visão geral, Ao vivo, Zonas, Histórico, Diagnóstico, desbloqueio)
```

## Preparado para depois

- O banco local já tem **unidade → dispositivo → câmera → sessão → eventos**. Cada notebook ganha um `dispositivo_id`. A unidade atual é "Ambiente de testes", nunca uma farmácia real.
- `camera.py` já aceita URL `rtsp://` (câmeras IP).
- O motor é um processo Python separado, pronto para virar serviço do Windows / instalador.
- Próximo passo para a rede toda: cada farmácia roda um motor, que envia só **números agregados** (não imagem) para tabelas próprias no Supabase. Precisa antes corrigir o login (aviso acima) e revisar a LGPD (aviso na loja, finalidade, retenção).

## Próximas etapas

4–6. ~~Zonas, entradas/saídas, permanência, caixa, atendimento, fila, atendentes, visão geral, histórico~~ (feito)
7. Sacolas/objetos: entrou com algo? pegou sacola no caixa? saiu com produto? → **compra provável** (sempre como estimativa, com "inconclusivo" quando não der pra ver). Testar o que o modelo genérico consegue; provavelmente treinar um modelo próprio de sacola com imagens da loja.
8. Conversão estimada (visitas com compra provável ÷ visitas concluídas)
