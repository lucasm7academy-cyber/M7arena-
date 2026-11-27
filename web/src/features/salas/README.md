# Salas — vitrine, participação, histórico e chat

O módulo contém a vitrine [Jogar](pages/Jogar.tsx), rota pública `/jogar`,
o histórico [MinhasPartidas](pages/MinhasPartidas.tsx), rota privada `/partidas`,
a composição [SalaMod1](pages/SalaMod1.tsx) para `/5v5/:id`, `/aram/:id`, `/1v1/:id`
e a Sala M7 de poker em [poker/pages](poker/pages/PokerLobby.tsx) para
`/sala-m7` e `/sala-m7/:roomId`. As páginas têm export default e import lazy no
[App](../../App.tsx) com suspense; somente o histórico usa `PrivateRoute`.
Não é a consolidação completa de Salas.

## Sala M7 — poker e entradas extras

[ExtraGamesSection](components/ExtraGamesSection.tsx) apresenta o Treino de Mira
diretamente abaixo das partidas finalizadas em `/jogar`; o card da Sala M7 está
fora desta seção até a mesa ser liberada. O treino fica sempre aberto, sem
acordeão, seta ou seletor. O componente não interfere em polling, cache, refs,
observer ou query `view=finalizadas`.

O bloco “Treino de Mira” mostra o
[AimStart](../aim/components/AimStart.tsx) completo: título, descrição e CTA
“Começar” à esquerda, Caitlyn solta à direita. Logo abaixo vem o top 20
([AimLeaderboard](../aim/components/AimLeaderboard.tsx)), com linha pessoal
baseada em envio confirmado e memória por usuário. Não existe arena em Jogar.
O link `/jogar?treino=1#aim-ranking` foca/rola até o ranking já visível,
com rolagem imediata em redução de movimento, sem interferir em `view=finalizadas`. O CTA vai para
`/treino-mira?iniciar=1`; a página de treino inicia a partida e consome o
parâmetro. Acesso direto sem query mostra a arena parada com AimStart. A sala
permite visitante (sem envio de nota) e bloqueia ponteiro sem mouse
(`pointer: coarse`/`none`, toque); sem `matchMedia` (SSR/jsdom) não bloqueia;
apresentação e ranking em Jogar continuam públicos. Envio autenticado só grava
quando passa pela regra de melhora/corte top 20. Regras e detalhes
do treino pertencem ao [README de Mira](../aim/README.md).

- [PokerLobby](poker/pages/PokerLobby.tsx) lista as mesas online abertas de
  `api.poker.tables()` (`GET /poker/tables`), com nome, blinds SB/BB, ocupação
  real (`ocupados`/`seats`) e status; falha na API vira aviso discreto com
  “Atualizar” e lista vazia mostra “Nenhuma mesa aberta — crie a primeira”.
  Cada card navega para `/sala-m7/<id>`. O botão “Criar mesa” só aparece para
  admin/proprietário: o modal oferece blinds 5/10, 10/20, 25/50 ou 50/100 e
  2–6 lugares, chama `api.poker.createTable` (o servidor também restringe a
  criação a admin/proprietário e calcula entrada de 100 BB) e entra na mesa
  criada; se a sessão expirar no POST, o 401 `nao_autenticado` leva ao login.
  Não existem níveis, tiers ou tags de mesa. A mesa da casa `m7` não é listada
  por `GET /poker/tables`: por URL direta ela serve à demo de layout
  (`?demo=1`, só DEV), não a uma mesa online publicada.
- [RoomCard](poker/components/RoomCard.tsx) adapta `GET /poker/tables` com
  `toOnlineLobbyRoom` (nome, blinds, ocupados, status) para o modelo de
  apresentação; a mesa online usa a paleta verde, o selo “Aberta” e navega para
  a mesa. `toLobbyRoom` (contrato antigo de `ApiPokerRoom`: verde para E, azul
  para treino e roxo para privada) continua exportado, sem consumidor ativo no
  lobby.
- [PokerRoomModal](poker/components/PokerRoomModal.tsx) é a criação de sala pelo
  endpoint antigo `/poker/rooms` (`api.post('/poker/rooms', body)`): nome,
  blinds 5/10, 10/20, 25/50 ou 50/100, 2–6 lugares, pública/privada com senha e
  `valendoEssencia`, com o servidor calculando entrada de 100 BB ou zero. O
  componente controla foco, Escape e retorno de foco; falha de criação mantém
  os campos e exibe aviso. Permanece no código sem entrada ativa — o lobby
  atual cria mesa online por `api.poker.createTable`.
- A guarda de mesa privada continua em [PokerTable](poker/pages/PokerTable.tsx):
  sem senha, renderiza `ModalSenhaSala` e leva a senha no estado da navegação
  para `usePokerOnline(room, tableId, senha)` e `api.poker.buyIn`; não entra em
  query string nem armazenamento local, e o servidor valida no buy-in. Hoje não
  há listagem que traga mesa privada — `GET /poker/tables` só devolve públicas —
  e o modal de criação por `/poker/rooms` não tem consumidor ativo, então esse
  caminho não é alcançável pelo lobby atual.
- [PokerTable](poker/pages/PokerTable.tsx) resolve `:roomId` em `POKER_ROOMS`
  (só a mesa da casa `m7`, usada pela demo) e, se não houver, em
  `api.poker.tables()`; id desconhecido ou mesa que deixou de estar aberta cai
  em “Mesa não encontrada”. A tela desenha o estado publicado pelo servidor. Em
  partida real, [usePokerOnline](poker/hooks/usePokerOnline.ts) chama
  `api.poker.buyIn(room.id, room.buyIn, senha?)`, abre
  `wss://<host>/ws/poker?table=<tableId>` (em dev, o realtime em `:3001`) e envia
  `poker_subscribe`. Cada `poker_state` substitui o estado da tela — a partida
  real não roda motor local. `poker_action` transporta só `{type, amount}`;
  erros de ação (`fora_da_vez`, `acao_invalida`, `valor_invalido`, …) viram aviso
  passageiro no console sem derrubar a mesa; falhas fatais de mesa/sessão levam à
  tela de erro com “Tentar de novo”. Ao sair, `poker_leave` libera a vaga e
  `api.poker.cashOut(sessionId, stack)` devolve o stack ao saldo do site (E).
- **Sem sentar automático**: depois do buy-in a mesa abre com o jogador sem
  vaga; o console mostra "Escolha uma vaga para sentar" e cada cadeira livre
  mostra "Entrar". O clique chama `sentar(index)` → `poker_sit {seat}`;
  `?assento=N` apenas destaca a cadeira N enquanto o jogador está sem vaga,
  não senta; sem o parâmetro, nenhuma vaga fica destacada. Sentado, clicar em outra
  vaga pede a troca; `assento_ocupado`, `assento_invalido` e `mao_em_andamento`
  (“Aguarde a mão terminar para trocar de vaga.”) viram aviso e não mudam a
  tela. O prazo de 10 s + reembolso vale só para quem ainda está sem vaga — uma
  troca recusada não devolve o buy-in.
- **Sair da vaga** (`poker_leave` + cashout) devolve o caixa e mantém o jogador
  na mesa, livre para escolher outra cadeira; sem sessão, o clique na vaga
  compra a entrada de novo. Sessão aberta sem vaga oferece no console “Sair da
  mesa e devolver o buy-in”.
- Espectador (sem sessão): o socket conecta e assina a mesa sem buy-in e sem
  `poker_sit`; a redação vem com `voce: false` em todos os assentos. As cartas
  fechadas ficam ocultas durante a mão; o board é público; no showdown só as mãos
  ativas (quem não foldou) são reveladas, nunca as de quem foldou. A mesa
  aparece normal, mas a vaga livre e o console mostram “Entre para sentar” e
  levam a `/login?next=/sala-m7/<id>`; o hook expõe `expectador`.
- Logado sem saldo para o buy-in: a mesa abre em modo leitura (`semSaldo`) em vez
  de virar tela de bloqueio. O console avisa “Sem fichas para sentar (faltam X)”
  e a vaga mostra “Sem saldo”; ambos abrem o depósito pelo evento global
  `m7:open-deposit`. Só `fase: 'erro'` bloqueia a mesa.
- Falha de assento de quem ainda está sem vaga: erro de `poker_sit` que não seja
  recusa da cadeira (`assento_ocupado`/`assento_invalido`/`mao_em_andamento`) ou
  10 s sem o assento do herói no estado devolve o buy-in com
  `api.poker.cashOut(sessionId, buyIn)` e mostra o erro — o saldo não fica
  preso numa sessão que nunca virou vaga.
- O servidor redige o estado por jogador: as cartas do próprio assento chegam
  abertas, as dos outros chegam como `cards: []` + `temCartas: true`, e o
  [PokerSeat](poker/components/PokerSeat.tsx) desenha o verso (`ocultas`).
  Assento `vazio` é desenhado como botão de vaga (“Entrar” no online e na demo,
  “Entre para sentar” para espectador).
- Reconexão com backoff de 1 s, 2 s, 4 s… até 10 s. O socket reabre e reenvia
  `poker_subscribe`; a vaga já ocupada volta no estado — não há `poker_sit`
  automático. Uma vaga clicada com o socket fora fica pendente e é pedida no
  primeiro estado da reconexão. Durante a queda o último estado fica na tela e o
  console avisa “Conexão com a mesa caiu”. Timers são limpos no unmount.
- Polling de segurança de 5 s (`GET /poker/tables/:id/state`, mesma redação do
  `poker_state`): só busca quando o último estado tem mais de 10 s (socket mudo)
  ou o socket está fechado/reconectando; pausa em aba oculta e volta no foco.
  Resposta atrasada só entra se tiver `handNo`/`turnEndsAt` mais novos (ou se o
  socket estiver fora) e nunca há duas requisições sobrepostas.
- `?demo=1` existe só em DEV e mantém o motor local de
  [usePokerRoom](poker/hooks/usePokerRoom.ts) para revisar layout: buy-in
  simulado, bots, nova mão manual e check/fold automático. É um caminho separado
  do jogo valendo E, nunca o da partida real. Na demo, a mesa usa fichas locais
  iguais ao buy-in (100 BB) sem débito; o caixa de treino fecha sem crédito nem
  ledger e não converte fichas em E. Não existe moeda separada: `wallet.mc` é o
  saldo do site (rótulo “E”) e é o mesmo que o buy-in debita e o cashout devolve.
  Buy-in/cashout e criação são autoridade da
  [API de Poker](../../../../api/src/modules/poker/README.md).
- A mesa mantém pote central com o botão **ALL-IN na própria barra do pote**
  (ausente para espectador/leitor; desabilitado fora da vez), blinds no topo,
  aposta/pagar no HUD flutuante, feltro verde com ribalta dourada, avatar com
  anel e stack em pill, dealer button dourado e verso com brasão M7. O herói usa
  o ícone Riot do perfil (`perfil.iconId`) quando existe; os demais assentos usam
  a URL de avatar do site que o servidor envia em `seat.avatar` — não há ícone
  Riot de terceiros. Sem imagem http(s) carregada, o assento cai na inicial do
  nome. A plaquinha DEALER fica parafusada na borda inferior do rail, com o
  crupiê (imagem) no topo. A vaga livre mostra “Entrar” (só ganha destaque com
  `?assento=N`) e o console de ações tem Fold/Check/Raise, sem All-in.
  [PokerDealer](poker/components/PokerDealer.tsx) é só a imagem do crupiê.
- O turno de 30 s é do **servidor**: `poker_state.turnEndsAt` (epoch ms) define
  o restante, contado com `agoraServidor()` de
  [clockSync](../../lib/clockSync.ts) depois de ler `timestamp` de
  `GET /api/health` na montagem e a cada nova mão (nunca `Date.now()` direto).
  Um intervalo de 250 ms atualiza `turnoRestanteMs`; o assento da vez mostra
  barra âmbar que fica vermelha nos últimos 5 s e o
  [ActionBar](poker/components/ActionBar.tsx) escreve `Sua vez · Ns` ou
  `Aguardando <nome> · Ns`. Ao vencer, o servidor aplica check gratuito ou fold
  e publica o novo estado; o cliente não age sozinho. Na demo,
  [usePokerRoom](poker/hooks/usePokerRoom.ts) mantém o relógio local, o
  check/fold automático e os timers dos bots. Falha de `/api/health` mantém o
  offset atual — com offset zero, o tempo cai no relógio local sem bloquear a
  mesa.
- Mão encerrada com `awards` exibe aviso de 4 s (`role="status"`,
  `pointer-events-none`) na mesa: `"<Nome> levou <valor> E · <tipo de mão>"`,
  usando `awards`/`seat.shown` do servidor (a demo preenche os mesmos campos no
  motor). Split lista os nomes e rotula `levaram`; vitória por fold (sem
  `shown`) informa `todos foldaram`.
- Na demo, a vaga do herói que saiu (“Entrar”) usa o mesmo ícone `UserPlus` e o
  mesmo tamanho/estilo do botão de vaga livre (`h-14 w-14` / `sm:h-16 sm:w-16`);
  o assento vazio continua `UserPlus` + “Entrar”. Online, o X do próprio assento
  executa `poker_leave` + cashout e mantém o jogador na mesa, com o caixa
  devolvido, para escolher outra cadeira.
- Loja de cosméticos fica recolhida em uma seção secundária “em breve”; nenhuma
  compra é simulada e os botões permanecem desabilitados.

Contratos de saldo, reserva e ranking pertencem ao servidor. A partida real de
poker é multiplayer e tem autoridade do servidor (`/ws/poker`); apenas a demo de
layout em DEV roda o motor local contra bots. Buy-in, cashout, baralho, turno e
resultado estão no [serviço de Poker](../../../../api/src/modules/poker/README.md).
Verificações desta camada: `npm run lint` e `npm run build` em `web`.
Canvas, toque, aparência responsiva, imagens remotas do crupiê e integração real
(mesa online, WebSocket, cashout) precisam de homologação em navegador; build não
os comprova.

Jogar lista salas por `api.matches.listCards` e carrega finalizadas por
`api.matches.list` quando a seção entra na área observada. Cache em memória
pinta a vitrine imediatamente, mas sempre há revalidação. Polling de 15 segundos
pausa em aba oculta, revalida no foco/visibilidade com piso de cinco segundos e
evita requests sobrepostos. Preserve assinatura/cache, refs e cleanup de
intervalo, listeners, observer e scroll por query `view=finalizadas`.

Criação e entrada são coordenadas na página, com modal de criação interno e
modais compartilhados de login, vínculo e senha. `api/salamod1` fornece modos,
helpers e criação; sala de times livre usa o POST específico atual. Autenticação
das ações, elegibilidade, saldo exibido e senha seguem SDK/contextos/regras
existentes; a vitrine continua pública. Helpers de rota e armazenamento de senha,
`CutCard`, `MCIcon` e modais permanecem compartilhados. Não criar ou entrar em
salas reais ao validar callbacks; simule também o `fetch` direto de sala de times.

[MinhasPartidas](pages/MinhasPartidas.tsx) exibe salas finalizadas do participante,
usando `api.matches.minhas({ limit: 200 })`, endpoint `/api/matches/minhas`, com shape
`ApiLegacySala`. O backend consulta `matches`/participantes encerrados, ordenados
por criação decrescente. Vários modos, incluindo salas vinculadas a campeonatos,
podem aparecer; não é um histórico genérico de jogos Riot ou bilhetes de aposta.
Os itens exibem “Sala #” e navegam para `/sala/:id` como no código existente.

Dependências compartilhadas: [AuthContext](../../contexts/AuthContext.tsx),
[PerfilContext](../../contexts/PerfilContext.tsx), [SDK](../../lib/api.ts) e
`getModoInfo` de [api/salamod1](../../api/salamod1.ts). O helper fornece ícone/cor;
a página mantém mapeamento dos dados, estatísticas, datas, loading e callbacks.

Cuidados com o estado atual: o efeito de perfil atualiza apenas o selo VIP;
não existe bloqueio de histórico por VIP no JSX atual. O histórico carrega no
efeito de montagem assim que `user.id` estiver disponível, usando `carregarDados`
e o endpoint existente. A dependência é o ID: renderizações comuns, alterações
de perfil e novos objetos do mesmo usuário não repetem a consulta. Uma nova
montagem ou identidade inicia nova carga; cleanup descarta respostas anteriores
antes do mapeamento e impede que encerrem o loading atual. A requisição já
iniciada não é abortada. Sucesso, vazio e erro encerram loading da carga ativa;
erro mantém o registro existente no console, sem UI própria de falha. Não reative
restrições VIP com base no comentário antigo do topo.

Permanecem externos os hooks de participação e transporte Realtime,
componentes de Draft/elegibilidade e a feature de sala de campeonato.
Não mover esses componentes compartilhados ou mudar regras de participação,
apostas, resultados e verificação Riot junto com ajustes de histórico.

Validação em `web/`: `npm run lint`, `npm run build` e
`npm run test:dom -- src/features/salas/pages/MinhasPartidas.dom.test.tsx`.
O [teste permanente](pages/MinhasPartidas.dom.test.tsx) monta React real no jsdom
com SDK/identidades simulados: carga, sucesso/vazio/erro, VIP, dependências,
remontagem, StrictMode e respostas após unmount/troca de identidade. A regressão
de carga falhou antes da correção e passou depois; não usa chamada manual.
Homologação visual/interativa em navegador e integração real permanecem pendentes.

## Fronteiras e dependências de SalaMod1

- [SalaMod1](pages/SalaMod1.tsx) é a composição das salas comuns nas rotas
  públicas `/5v5/:id`, `/aram/:id` e `/1v1/:id` do App. Coordena vagas,
  confirmação, tela de draft, resultado, elegibilidade e chat; o servidor decide
  estados/regras. A página já está neste módulo; os contratos compartilhados
  permanecem nos locais indicados abaixo.
- [useSalaChat](hooks/useSalaChat.ts) e
  [ChatDaSala](components/ChatDaSala.tsx) têm somente SalaMod1
  como consumidor direto. O hook mantém mensagens/não lidas, histórico pelo SDK
  e expiração de 24h; o widget carrega no mount e envia por callback.
- [useSalaSimples](../../hooks/useSalaSimples.ts) é usado em runtime somente por
  SalaMod1, mas exporta `ErroElegibilidade` para
  [ModaisElegibilidade](../../components/partidas/ModaisElegibilidade.tsx).
  Esses modais e seus recortes também atendem Perfil e depósitos/saques.
  Não mover o hook como privado sem avaliar essa fronteira de tipo compartilhada.
- [useSalaRealtime](../../hooks/useSalaRealtime.ts) atende o hook comum e
  [SalaCampeonato](../sala-campeonato/README.md). O
  [README de Realtime](../../../../api/src/realtime/README.md) descreve o protocolo. Contrato:
  update/reconnect/status, chat e prévia de draft; socket `/ws`, com assinatura,
  refetch/debounce, reconexão e cleanup. Não alterar o transporte neste avanço.
- [DraftRoom](../../components/draft/DraftRoom.tsx) e
  [VagaSlot](../../components/partidas/VagaSlot.tsx) são usados pelas duas salas;
  regras/prazos do draft vêm do servidor, e ações chegam por callbacks.
  Tipos, áudio e componentes de draft permanecem compartilhados.
  O desenho do DraftRoom tem duas composições a partir das mesmas peças: em
  paisagem (desktop/notebook, tablet deitado, celular deitado) vale o layout
  absoluto em `vmin`; em retrato o conteúdo vira uma coluna centralizada e
  rolável, na ordem menu em linha, bans dos dois lados na mesma linha, fase +
  barra de turno + relógio, bolas dos dois times, picks do lado azul, picks do
  lado vermelho e grid de campeões com busca/filtro — com a barra de confirmar
  fixa no rodapé. As linhas dividem a largura (`flex-1`/`min-w-0`) para não
  estourar em telas estreitas. A troca é por orientação da tela (`landscape`),
  não por jogador ou modo. Quando o servidor marca o draft como `finished`, o
  chrome (relógio, fase, bans, picks, grid e confirmar) sai em fade de 300ms, as
  duas bolas viajam para o centro por `layoutId` e o tema de finalização sai em
  rampa; a tela de partida (`aoVivo`) usa a mesma composição central com
  [TeamBall](../../components/draft/TeamBall.tsx), então as bolas não saltam na
  troca. Essa transição só aparece enquanto a página mantém o DraftRoom montado
  depois do fim — hoje a sala de campeonato (janela pós-draft); em `/5v5` e
  `/aram` o componente sai de cena no mesmo update.
- SDK, contextos, `api/salamod1`, relógio/som e serviços backend continuam nos
  locais atuais. Procure entrada/saída/confirmação/tick em useSalaSimples e seus
  helpers HTTP; estado do chat em useSalaChat; conexão/eventos em useSalaRealtime.
  Não mover Draft, Realtime, elegibilidade ou serviços de campeonato em conjunto
  com uma movimentação isolada da página.

## Chat da sala comum

O hook guarda estado; o widget apresenta mensagens e recebe callbacks da página.
`ApiSalaChatMensagem` continua no SDK compartilhado. SalaMod1 liga recebimento
e reconexão de useSalaSimples ao hook; histórico vem de `api.matches.mensagens`,
na montagem do widget e na reconexão. IDs deduplicam recebimentos, mensagens de
outros usuários incrementam não lidas e abertura/scroll ao fim marcam leitura.
O envio usa o callback existente; transporte e autenticação continuam externos.

Mensagens expiram após 24 horas, com limpeza a cada cinco segundos e
`clearInterval` na desmontagem. Preserve dependências dos efeitos e refs de
scroll. O widget não tem UI própria de loading/erro nem rótulos de horário;
falha do histórico é registrada pelo hook. Não acrescentar esses estados numa
movimentação. Não há testes frontend específicos de Chat no repositório;
comparadores externos cobrem estado, timers e callbacks simulados. DOM, scroll
real, WebSocket e integração autenticada ainda exigem homologação em navegador.
