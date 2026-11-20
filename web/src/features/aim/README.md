# Treino de mira

Mini-jogo de sobrevivência no estilo osu!: modo único **Flick**, cinco vidas e
nota de SS a D. A rota `/treino-mira` é carregada por import lazy no
[App](../../App.tsx); visitantes podem jogar normalmente, mas a arena só abre em
aparelho com ponteiro fino (mouse) — toque vê a tela de bloqueio.
Apresentação e top 20 ficam abertos em `/jogar`, abaixo das partidas finalizadas.
A [Home](../home/README.md) oferece outra entrada após o cronograma de jogos,
sem anúncio de poker.

## Responsabilidade e arquivos

| Arquivo | Papel |
|---|---|
| [pages/TreinoMira.tsx](pages/TreinoMira.tsx) | Acesso de visitante, bloqueio por ponteiro (toque), barra, arena, início automático e resultado. Passa `flick` fixo ao hook. |
| [domain/engine.ts](domain/engine.ts) | Motor puro mutável em campo de referência 1280×720: spawn, escala por diagonal, vidas, nível, timing, dificuldade, métricas, telemetria de acerto, nota local e semente de exemplo. Movimento/Precisão existem internamente, sem seletor na UI. |
| [hooks/useAimGame.ts](hooks/useAimGame.ts) | Estado em ref, loop RAF, medição do canvas (real × DPR), encerramento ao ocultar a aba, HUD, telemetria e envio da rodada. |
| [hooks/useAimSound.ts](hooks/useAimSound.ts) | Efeitos sintetizados de acerto/erro/nível; mute persistido, sem arquivos de áudio. |
| [hooks/useAimPersonalScore.ts](hooks/useAimPersonalScore.ts) | Respostas de envio confirmadas em memória por usuário; sem persistência no navegador. |
| [components/AimCanvas.tsx](components/AimCanvas.tsx) | Área clicável full-bleed (100% do palco, sem barras) e camadas de início/resultado. |
| [components/drawAim.ts](components/drawAim.ts) | Canvas 2D: alvos, burst, pontos, erros, banner de nível e rastro contínuo do cursor. Não conhece React. |
| [components/AimRoomHeader.tsx](components/AimRoomHeader.tsx) | Voltar para Jogar, título textual “Treino de Mira” e HUD. |
| [components/AimHud.tsx](components/AimHud.tsx) | Corações vermelhos, Nível/Pontos/Tempo e som. Sem combo/APM/acerto. |
| [components/AimStart.tsx](components/AimStart.tsx) | Apresentação com o logo `/images/treino-mira/titulo-v2.webp`, Caitlyn e CTA em Jogar, Home e arena parada. |
| [components/AimResult.tsx](components/AimResult.tsx) | Nota, pontuação, arte por faixa, métricas 2×2, estado do envio e replay. |
| [components/AimLeaderboard.tsx](components/AimLeaderboard.tsx) | Top 20 Flick, destaque pessoal confirmado, estados vazio/erro e exemplos na falha. |
| [components/frames.ts](components/frames.ts) | Recortes e paletas de nível/nota. |

## Acesso e fluxo

- **Login opcional para jogar:** após carregar AuthContext, visitante acessa
  a arena normalmente. Sem sessão, a nota não é enviada e o resultado mostra
  “Entre para salvar sua nota”. Não há redirecionamento automático para Login.
  O [Login](../identity/pages/Login.tsx) continua suportando `next` se começar
  com `/`, mas não `//`, com fallback `/lobby`; é um caminho suportado, não
  um gate ativo da sala.
- **Sem mouse, sem arena:** o critério é a capacidade de ponteiro
  (`matchMedia('(pointer: coarse), (pointer: none)')`), lido de forma síncrona na
  primeira pintura (estado inicial) e reavaliado no evento `change` com cleanup.
  Pega celular e tablet em qualquer orientação — celular deitado tem 812px de
  largura e passava pelo antigo `max-width: 767px` — e aparelho sem ponteiro;
  `any-pointer` fica de fora porque notebook com tela de toque joga de mouse.
  No lugar da arena fica um cartão central recortado no dourado com a Caitlyn
  local (`/images/treino-mira/caitlyn.webp`; se a arte falhar, um ícone de mira
  ocupa o mesmo quadro), o título “Disponível apenas no desktop”, a explicação
  (no toque a disputa do ranking fica injusta) e **Voltar para Jogar**.
- `idle`: barra e arena parada com AimStart. Não há ranking nem seletor de modo
  dentro da sala. O botão começa Flick.
- `/treino-mira?iniciar=1`: com mouse, um RAF inicia a
  rodada e remove somente `iniciar` via replace. Cleanup/ref evitam início
  duplicado. Sem mouse o autostart não agenda nada — a primeira pintura já é a
  tela de bloqueio. Autostart pode precisar do primeiro clique para desbloquear
  WebAudio; o jogo não espera pelo áudio.
- `playing`: `startAim` e `tick` usam `performance.now()`. Somente pointerdown
  primário **e confiável** (`event.isTrusted`) chama `hitTest`: `dispatchEvent`
  sintético não pontua, e cada clique resolve no máximo um alvo. Arrastar, mover
  ou manter o botão pressionado não pontua. Rastro é apenas visual.
- Vidas zeradas encerram a rodada; o hook captura resultado e, com sessão,
  envia `api.aim.submitScore`. Visitante não envia. Não há encerramento por
  cronômetro no motor. **Ocultar a aba durante `playing` também encerra** a
  rodada, marcada com `interrompida` (ver Regras do motor).
- `finished`: resultado sobre a arena, com “Jogar de novo” como única ação
  principal. Falha no envio conserva retry inline; gravação exibe posição da API.
  `saved:false` não é erro: mostra “Fora do top 20 — a nota não entrou no ranking”.
  Não há mini ranking no card. Um envio já iniciado pode confirmar na memória
  pessoal depois de sair da sala. Desmontar não envia rodada parcial. Rodada
  interrompida pela aba oculta mostra “Rodada encerrada: aba em segundo plano”
  abaixo do título, sem mudar nota, cartão ou botões.

## Campo e clique

- O canvas é **full-bleed**: ocupa 100% do palco (`flex-1 min-h-0`, sem aspect
  ratio, sem barras e sem fundo próprio) e `state.width/height` são o tamanho
  real em CSS px. O backbuffer aplica DPR até 2.5. A área de jogo se mistura com
  o fundo da sala: nada de faixa/painel preto marcando onde é clicável.
- Dificuldade relativa constante sem letterbox: `escalaDoCampo(state) =
  hypot(width, height) / 1280×720 (1468)`, presa em `[0.45, 2.2]`, multiplica
  raio inicial/final, velocidade do modo movimento e margem de spawn (`pad`);
  as distâncias de spawn já são frações da diagonal real. Janela de 1920×900 ou
  de 900×600 mantém a mesma proporção alvo/campo.
- Caminho do clique: `getBoundingClientRect` do canvas (agora a área toda) →
  `(clientX - left) / rect.width × state.width` e o mesmo no eixo Y → `hitTest`;
  DPR não entra no mapeamento porque só afeta o bitmap. A mira segue o ponteiro
  em qualquer ponto do campo e some só ao sair do canvas.

## Regras do motor

- Começa com **5 vidas**. Clique vazio e alvo expirado custam uma vida cada,
  limitadas a zero. Cada múltiplo de **20 níveis** recupera um coração, teto 5.
- **Nível = alvos que realmente apareceram** (`nextId - 1`), não acertos nem
  pontos. Tentativas bloqueadas de spawn não avançam o nível. HUD publica
  mudanças no frame de spawn, além das atualizações periódicas de ~240ms.
- Pontos por janela de vida do alvo: **300** antes de 40%, **100** de 40% até
  antes de 75%, **50** no restante. Score é a soma, sem combo ou bônus adicional.
  `hits`, `misses` e `expired` são separados; acerto percentual inclui os três.
- Raio constante **até nível 100**, salvo ajuste para caber na área, e sempre
  proporcional ao campo pela `escalaDoCampo`. Depois
  encolhe por `clamp((nível-100)/80,0,1)`, atingindo o raio final no nível 180.
  O anel de aproximação fecha durante a vida do alvo, sem encolher seu corpo.
- Dificuldade usa score/tempo com smoothstep e filtro exponencial de 18s; governa
  duração, intervalo de spawn, quantidade e velocidade, não a cor.
- Spawn alterna distâncias próximas/longas, começando perto/perto/longe e
  convergindo para perto/longe entre níveis 20 e 60. Evita sobreposição e limita
  as tentativas; sem posição livre, tenta em outro ciclo. Redimensionar a janela
  atualiza o campo e só traz para dentro alvos que ficariam fora da área
  clicável.
- Esconder a aba durante a rodada **encerra como morte** (`finish(true)` no
  hook), com `interrompida: true` no resultado. Minimizar para estudar o mapa
  não é jogo; não há pausa com deslocamento de relógio.
- Telemetria da rodada (máx. **400 amostras** por lista, descartando as mais
  antigas): `intervalos` em ms entre acertos consecutivos (o primeiro não entra),
  `distancias` em px lógicos entre o alvo anterior e o acertado, mais os
  contadores `hits`/`misses`/`expired` e o `viewport` `{ w, h, dpr }` medido no
  início em CSS px do canvas. Não altera pontuação, vidas ou nota.

## Apresentação e som

- HUD na barra: voltar + **“Treino de Mira”** em texto, corações vermelhos
  `#e5484d`, **Nível/Pontos/Tempo** em colunas com separadores finos e som.
  Não mostra combo, APM ou acerto; os números não têm caixas individuais.
- Cor por faixa de **20 níveis**: 1–19 rosa `#ff66aa`, 20–39 azul `#66ccff`,
  40–59 verde neon `#39ff14`, 60–79 roxo `#a25fff`, 80–99 laranja `#ff9f43`;
  nível 100 reinicia rosa. Usa `floor(nível/20) % 5`, com transição de 300ms.
  Nível, pontos e feedback de acerto seguem essa paleta.
- Cada múltiplo de 20 gera evento único `level`: banner pixelado **“LEVEL N”**
  por 700ms e blip/arpejo curto, independentemente de pontuar; sem flash de tela.
- Alvo com anéis, gradiente e índice central, **sem sorriso**. Acerto usa
  anéis/partículas na cor da faixa, **sem flash branco**. Erro/expiração mostra X,
  shake curto do campo e vermelho restrito à borda.
- Cursor com path contínuo de curvas quadráticas, ring buffer de 16 amostras e
  interpolação em saltos; clique não limpa o rastro. Saída/aba oculta/replay limpam.
  Redução de movimento omite rastro/shake e simplifica burst/banner/confete.
- Fundo oficial vem de LayoutWrapper; o canvas limpa cada frame e fica
  **transparente** (sem fundo/painel próprio), sem duplicar imagem/fundo. Palco
  fixo abaixo do header, sem portal; sidebar sobrepõe o campo sem
  redimensioná-lo. O canvas ocupa a área toda: sem faixa preta marcando o clique
  e sem barra de rolagem.
- Som via AudioContext desbloqueado por gesto, com blips de acerto/erro e arpejo
  de nível, sem música. Mute persiste em `localStorage['m7:aim:muted']`.
  Falha de áudio/storage não impede jogar; desmontagem fecha o contexto.

### Resultado

- Nota **SS→D sem itálico**, com borda do card e botão **“Jogar de novo”** na
  cor da nota. Pontuação e nível usam a cor da faixa alcançada na morte.
- Caitlyn por faixa: `/images/treino-mira/caitlyn-bom.webp` (SS/S),
  `/images/treino-mira/caitlyn-medio.webp` (A/B) e
  `/images/treino-mira/caitlyn-ruim.webp` (C/D). Assets em
  `web/public/images/treino-mira/`; erro de carga tenta uma vez `caitlyn.webp`.
- Métricas **2×2**: Nível, Reação, Acerto e Acertos/erros (erros incluem expirados).
  Reação média positiva **≤250ms verde neon**, acima disso vermelha; sem acertos
  mostra “—”. S/SS recebe confete leve quando movimento não está reduzido.

### Ranking

- Consulta explícita `leaderboard('flick', 20)`; default compartilhado não muda.
  No desktop (`lg`), duas colunas **1–10 | 11–20** quando há 20 linhas; com menos
  linhas divide na metade. Em telas menores, as colunas ficam empilhadas.
- Sem divisória por linha: posição em bolinha, avatar ou inicial, **tag antes
  do nick** do Riot ID (fallback para `name`) e pontos + nota inline.
- Mantém a ordem recebida do servidor. Destaque “Você” usa id confirmado do
  score, não nome. “recorde” só aparece ao superar recorde previamente confirmado
  na mesma montagem; não há consulta histórica pessoal.
- **Semente de 20 linhas somente em falha** da API ou resposta sem `rows` válido,
  identificada como exemplo. Resposta válida vazia mostra “Ninguém pontuou ainda”;
  não é preenchida com seed. Exemplos não são telemetria nem posição pessoal.

## Contratos e dependências

- [SDK](../../lib/api.ts) `api.aim.leaderboard(mode, limit)` → `{ rows }`.
  Linha: `id`, `name`, `riotNick`, `riotTag`, `avatarUrl`, `mode`, `score`,
  `accuracy`, `apm`, `grade`, `at`. Campos Riot/avatar podem ser nulos.
- `submitScore({ mode, score, accuracy, apm, combo: 0, durationMs, hits, misses,
  expired, viewport, telemetria })` → `{ ok:true, saved, row, position }`. O
  corpo acrescenta a telemetria da rodada: `viewport` é o canvas em CSS px no
  início e `telemetria` traz `intervalos`, `distancias` e `diagonal` (diagonal
  real do canvas, `hypot(w, h)` arredondada). O SDK já declara os campos extras; o hook
  monta o corpo com o tipo do método intersectado com `AimRoundTelemetry`, sem
  duplicar o contrato. `ApiAimScore`/`ApiAimSubmitResult` não mudam; a
  leitura, a validação e a decisão de coerência são do servidor. Só há inserção
  quando a rodada passa na
  regra de melhora/corte do top 20: jogador presente no top atual precisa
  superar seu score; fora dele, precisa alcançar o score do 20º (ou zero
  enquanto não há 20 jogadores). Sem melhora, `saved:false`, `row:null`, sem
  escrita; não é erro. Detalhes e limites da decisão estão no README da API.
  `combo` é legado enviado como zero; não há combo no
  jogo. APM continua calculado/enviado, sem exibição no HUD/resultado/ranking.
- Servidor valida faixas (duração **1000..3600000ms**, 1s..1h), arredonda
  accuracy, recalcula nota e determina posição. Regras no
  [README da API](../../../../api/src/modules/aim/README.md).
  A prévia local pode diferir perto dos limiares pelo arredondamento da API.
- GET retorna ranking limitado, sem `userId` ou consulta histórica pessoal;
  `id` é de score. Não inventar posição/recorde fora de dados confirmados.
- [AuthContext](../../contexts/AuthContext.tsx) controla a disponibilidade do envio,
  não exige login para jogar.
  Se sessão cair no envio (401), o hook mantém estado ignorado/convite de login;
  400/falha exibe erro com retry.
- Memória pessoal por usuário é volátil: reload perde confirmações, sem ranking
  persistido no navegador. Apenas mute usa armazenamento local.

## Consumidores e limites

- [ExtraGamesSection](../salas/components/ExtraGamesSection.tsx): apresentação e
  ranking em Jogar, sem arena e sem alterar polling/cache de partidas.
  `/jogar?treino=1#aim-ranking` foca/rola a lista já aberta, imediatamente com
  redução de movimento.
- [Lobby](../home/pages/Lobby.tsx): AimStart após UpcomingMatches, antes dos
  TopTeamsStickers. Não há anúncio de poker na Home.
- A rodada e o **score nascem no cliente**. O servidor recalcula nota e posição,
  mas não reexecuta a partida: **não existe anti-cheat**. Ranking é treino/vaidade,
  sem EA, MC, prêmio ou classificação de torneio. Mesa de poker é outro domínio,
  também local contra bots, documentado em [Salas](../salas/README.md).
- Login só é exigido pelo POST de score; o bloqueio por ponteiro é controle da
  página, não anti-cheat. GET do ranking continua público. Rodadas fora das
  faixas da API podem ser jogadas no motor, mas recusadas no envio.
- React não renderiza por frame; ResizeObserver do canvas mede o campo real e o
  backbuffer, com DPR até 2.5. Sem resposta do ranking há exemplos; falha no
  envio não vira nota confirmada.
- **Custo de servidor:** loop, canvas, som e pontuação rodam inteiramente no
  cliente. O fluxo normal autenticado faz **um único POST no fim**; visitante
  não faz POST. Não há polling da rodada, WebSocket, cron ou escrita por frame.
  O ranking faz GET na montagem/atualização explícita, sem polling; retry manual
  do envio pode gerar outro POST, não um ciclo periódico.
- Verificações pertinentes de código: `npm run lint` e `npm run build` em `web/`.
  Não homologam pintura, mouse, áudio, navegação/login ou imagens em navegador.
  Mobile tem tela de bloqueio, não arena homologada para toque. Edição documental
  exige conferir fontes/links, árvore e grafo, não testes funcionais.
  O bloqueio é de página e depende do navegador reportar `pointer: coarse`; não
  há verificação de navegador/ponteiro real nas checagens de código.
