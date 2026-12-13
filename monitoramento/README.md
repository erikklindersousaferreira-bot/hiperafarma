# Monitoramento Inteligente — Beta (Etapas 1 a 3)

Módulo experimental do sistema de solicitação da Hiperafarma. Nesta fase:

- **Acesso privado**: só a conta `admin`, só no seu computador e com uma **segunda senha** própria.
- **Câmera real**: a webcam do notebook aparece ao vivo no painel.
- **IA de pessoas**: cada pessoa recebe um número temporário (Cliente #001, #002…), seguido enquanto anda, vira ou fica escondida por alguns segundos.

Ainda **não** tem (próximas etapas): zonas e linhas, entradas e saídas, tempo de permanência, caixa, sacolas, conversão, visão geral e histórico de visitas.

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
- **Diagnóstico**: FPS, tempo da IA, CPU, memória, contadores do rastreamento, erros e o registro dos últimos eventos.

Trocar a senha: `monitoramento\trocar-senha.bat` (derruba quem estiver com o módulo aberto).

## O que a IA faz nesta fase

- **Detecção**: YOLOX (Megvii, **Apache-2.0**) rodando no processador com ONNX Runtime. O modelo é escolhido sozinho: `yolox_tiny` em computador com 6+ núcleos, `yolox_nano` abaixo disso. Dá para forçar em `dados/config.json` → `"modelo"`.
- **Rastreamento**: previsão de movimento (filtro de Kalman) + sobreposição das caixas + cor da roupa, no estilo ByteTrack/BoT-SORT.
- **Número só para quem é de verdade**: precisa aparecer em 3 quadros seguidos para ganhar número (evita "fantasmas").
- **Sumiu e voltou**: fica "perdida" por até 8 s. Se reaparece em lugar plausível com roupa parecida, recupera o mesmo número.
- **Na dúvida, não chuta**: se a roupa bate com mais de uma pessoa perdida (ex.: duas camisas iguais), registra **inconclusivo** e dá um número novo.
- "Sumiu da imagem" **não** quer dizer "saiu da loja" — isso só vai existir com as linhas virtuais (etapa 5).

## Testes

`monitoramento\rodar-testes.bat` roda 19 testes automáticos:

- **Rastreamento**: pessoa andando ganha um número só; duas pessoas se cruzando mantêm os números; escondida por 2 s recupera; virar de costas mantém; duas roupas iguais viram inconclusivo; ruído de 1 quadro é descartado; quem sai é encerrado.
- **Segurança**: hash, trava por tentativas (inclusive depois de reiniciar), bloqueio por inatividade, troca de senha derruba sessões.
- **API**: tudo nega sem senha, origem estranha bloqueada, WebSocket exige senha, módulo desativado.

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
    camera.py            webcam com reconexão (pronto pra RTSP no futuro)
    detector.py          YOLOX via ONNX Runtime
    aparencia.py         cor de camisa/calça (sem rosto)
    rastreador.py        números temporários, recuperação, inconclusivos
    pipeline.py          liga câmera → IA → painel
    banco.py             SQLite local (unidade, dispositivo, câmera, sessões, eventos)
  dados/                 (criada sozinha, fora do git) config, hash da senha, banco
  modelos/               (baixados sozinhos, fora do git)
src/monitoramento/       telas do painel (Ao vivo, Diagnóstico, desbloqueio)
```

## Preparado para depois

- O banco local já tem **unidade → dispositivo → câmera → sessão → eventos**. Cada notebook ganha um `dispositivo_id`. A unidade atual é "Ambiente de testes", nunca uma farmácia real.
- `camera.py` já aceita URL `rtsp://` (câmeras IP).
- O motor é um processo Python separado, pronto para virar serviço do Windows / instalador.
- Próximo passo para a rede toda: cada farmácia roda um motor, que envia só **números agregados** (não imagem) para tabelas próprias no Supabase. Precisa antes corrigir o login (aviso acima) e revisar a LGPD (aviso na loja, finalidade, retenção).

## Próximas etapas

4. Editor de zonas e linhas sobre a imagem (coordenadas normalizadas)
5. Entradas/saídas pelas linhas + tempo de permanência
6. Caixa, atendimento e fila
7. Sacolas/objetos (testar o que o modelo genérico consegue; depois treinar modelo próprio)
8. Visão geral, histórico de visitas com linha do tempo e conversão estimada
