# Sala M7 (poker) — saldo do site (E)

## Fronteira HTTP

O [bootstrap](../../index.ts) monta o router em `/api/poker`. Autenticação pelo
helper compartilhado [getAuthUser](../../lib/content.ts) (cookie `m7_session` ou
Bearer).

| Arquivo / prefixo | Método e caminho relativo | Contrato |
|---|---|---|
| [routes.ts](routes.ts), `/api/poker` | `GET /rooms` | Público, identidade opcional. `{ rooms }`: mesa da casa `m7` e mesas abertas públicas; privadas aparecem somente para o dono. |
| [routes.ts](routes.ts) | `POST /rooms` | Autenticado. `{ name, sb, bb, seats, isPrivate, password?, valendoEssencia }`; devolve `{ ok, room }`. |
| [routes.ts](routes.ts) | `POST /buyin` | Autenticado. `{ roomId, buyIn, password? }`; debita o saldo do site (`mc`) quando aplicável e abre sessão. Devolve `{ ok, sessionId, saldo }`. Sessão aberta na mesma mesa é reaproveitada sem novo débito. |
| [routes.ts](routes.ts) | `POST /cashout` | Autenticado. `{ sessionId, stack }`; credita `mc` e fecha a sessão. Devolve `{ ok, saldo, payout }`. |
| [routes.ts](routes.ts), `/api/poker` | `GET /tables` | Público. Lobby das mesas online abertas e públicas: `{ tables }` com `{ id, name, sb, bb, buyIn, seats, ocupados, status }`. `ocupados` conta `poker_sessions` abertas por `roomId`. |
| [routes.ts](routes.ts) | `POST /tables` | Autenticado e restrito a `admin`/`proprietario` (`403 somente_admin`). `{ sb, bb, seats, name? }`; cria a sala pública com as mesmas faixas de blind/lugares e devolve `{ ok, tableId }`. Buy-in não vem do corpo: `100 * bb`. |
| [routes.ts](routes.ts) | `GET /tables/:id/state` | Público, identidade opcional (sem sessão = espectador). Proxy da rota interna do realtime (`GET /internal/poker/state`, `POKER_REALTIME_URL`): devolve `{ state }` com a **mesma** redação do `poker_state`, `Cache-Control: no-store`; repassa 404 `mesa_nao_encontrada` e devolve 503 `estado_indisponivel` em rede/timeout. Teto de 30 leituras/min por IP (`429 rate_limited` + `Retry-After`). Fallback local só em dev/teste sem realtime. |

## Mesa online — autoridade do servidor (fase 1)

O jogo online (`/ws/poker`) roda em [table.ts](table.ts), com o motor copiado para
[api/src/lib/poker/engine.ts](../../lib/poker/engine.ts) (mesmas regras de
`web/src/features/salas/poker/domain/engine.ts`; o cliente mantém a cópia dele
até a fase 2). O estado mora em **memória**: reiniciar o processo do realtime
encerra as mesas e as mãos. Persistir mão/turno é fase 2; as salas e as sessões
de buy-in/cashout continuam em `poker_rooms`/`poker_sessions`.

- **Sem bots; espectador só assiste**: a mesa recebe jogadores. O socket aceita
  conexão sem sessão como espectador — assina, recebe a redação sem cartas
  fechadas e não senta nem age. Sentar exige `poker_sessions` aberta daquele
  usuário naquela mesa; as fichas do assento são o `buyIn` já debitado (não há
  carteira paralela). Buy-in zero (treino) não senta no online — treino continua
  no cliente.
- **Assentos fixos**: a mesa tem `seats` lugares (2..6); assento vago fica fora
  da mão. O servidor abre a mão sozinho quando há dois jogadores com fichas e
  espera ~4 s após o fim para começar a próxima.
- **Timer de turno no servidor**: `turnEndsAt` é epoch ms (`agora + 30 s`),
  recalculado a cada ação. Vencido, o servidor aplica check se for de graça e
  fold se houver aposta, e passa a vez. O cliente só desenha o prazo. Além do
  timer por mesa, o processo realtime mantém um [vigia de 1 s](../../realtime/README.md#relógio-da-mesa-online)
  que chama `processarTimers()` para todas as mesas em memória — rede de
  segurança idempotente, não uma garantia de persistência.
- **Saída no meio da mão**: `poker_leave` folda na hora e libera a vaga quando a
  mão termina (as fichas já apostadas seguem no pote). O cashout da sessão
  continua sendo o `POST /api/poker/cashout`.
- **Escolha e troca de vaga**: `poker_sit` aceita `seat`; o jogador pode trocar
  de cadeira na mesma sala fora de mão, levando o próprio stack e liberando a
  anterior. No meio da mão a troca é `mao_em_andamento` — sair da mão continua
  sendo `poker_leave` (fold).
- **Polling de segurança**: `GET /tables/:id/state` é servido pelo app via proxy
  à rota interna do realtime (`/internal/poker/state`) — a única que vê a mão em
  memória. A redação é a mesma do WebSocket e sem cache; o teto é 30 leituras/min
  por IP. O cliente só consulta quando o último `poker_state` tem mais de 10 s ou
  o socket está fechado/reconectando.

### Protocolo `/ws/poker`

O upgrade é roteado em [realtime/index.ts](../../realtime/index.ts) depois do
mesmo handshake do resto do WebSocket (`Origin` + `m7_session`). Sem sessão a
conexão entra como espectador (assina, recebe a redação sem cartas fechadas; não
senta nem age).

| Sentido | Mensagem | Contrato |
|---|---|---|
| Cliente → servidor | `{ t: 'poker_subscribe', tableId }` | Assina uma sala aberta de `poker_rooms`; materializa a mesa em memória e devolve o snapshot. |
| Cliente → servidor | `{ t: 'poker_sit', seat? }` | Senta na vaga `seat` (0..lugares-1) ou, sem `seat`, na primeira livre, usando a sessão de buy-in. Vaga de outro = `assento_ocupado`; fora do intervalo/não inteiro = `assento_invalido`. Já sentado: mesma vaga é no-op; outra vaga troca de cadeira fora de mão (mesmo stack), no meio da mão = `mao_em_andamento`. |
| Cliente → servidor | `{ t: 'poker_action', action }` | `action: { type: 'fold'|'check'|'call'|'bet'|'raise'|'allin', amount? }`, validada por `legalActions`; fora da vez = `poker_error: fora_da_vez`. |
| Cliente → servidor | `{ t: 'poker_leave' }` | Sai do assento (fold imediato no meio da mão). |
| Servidor → cliente | `{ t: 'poker_state', state }` | Snapshot **redigido** para aquele jogador, no subscribe e a cada mudança da mesa. |
| Servidor → cliente | `{ t: 'poker_error', erro }` | Ação ilegal, mesa cheia, sessão ausente, assento inválido/ocupado, `mao_em_andamento`, `rate_limited`. Não derruba a conexão. |

Limite de 10 mensagens/s por socket (janela de 1 s).

### Segredo das cartas

`redigirEstado(state, userId)` é o único caminho de estado para o cliente:

- `seat.cards` vai completo só para o **próprio** jogador; os demais recebem
  `cards: []` com `temCartas: true`.
- No **showdown**, as cartas aparecem apenas para assentos `!folded` que
  chegaram ao fim; quem foldou nunca revela.
- `deck` nunca é serializado; `board` é público. O payload também não expõe
  `userId`, `bot`, `style` nem `isHero` dos outros assentos — só `voce: true` no
  assento do destinatário.


## Regras e invariantes

- **Moeda única**: `user_wallets.mc` é o saldo do site (E) e a moeda da mesa; é
  a mesma carteira das salas e do Pix, sem carteira paralela. A antiga coluna
  `ea` foi fundida em `mc` pela migration 0003 e não existe mais. Depósito e
  saque por Pix estão temporariamente desligados por decisão do dono enquanto o
  projeto está em desenvolvimento (`PAYMENTS_ENABLED`/`WITHDRAWALS_ENABLED`); a
  exposição do cashout informado pelo cliente continua nas limitações abaixo.
  O ledger novo usa `currency = 'mc'` e os kinds `poker_buyin` (amount negativo)
  e `poker_cashout` (amount positivo), sempre com `balance_after` e `ref_id` da
  sessão. As linhas históricas com `currency = 'ea'` permanecem intactas como
  registro do que era EA à época.
- Há uma única mesa da casa: `m7`, buy-in exato 2000, blinds 10/20 e 6 lugares.
  Não há tiers, classificação ou raridade. A rodada determina as apostas.
- Mesas criadas têm nome após trim de 3..40 caracteres, lugares inteiros 2..6
  e pares de blinds 5/10, 10/20, 25/50 ou 50/100. Blinds fora desses pares
  retornam 400 `blinds_invalidos`. `valendoEssencia` e `isPrivate` são booleanos
  obrigatórios. O servidor calcula `buyIn = 100 * bb` se valendo essência, ou
  zero para treino; campo extra `buyIn` na criação não determina o valor.
- Privada exige senha de 4..32 caracteres, armazenada com bcrypt. A senha é
  exigida de qualquer jogador no buy-in, inclusive do dono; erro = 400
  `senha_invalida`. Nenhuma resposta expõe `passwordHash`.
- Cada sala retornada tem `{ id, name, sb, bb, buyIn, seats, seated, isPrivate,
  ownerName }`. A casa tem `ownerName: "M7"`; `seated` conta sessões abertas
  por `roomId`, não bots. Mesas do banco são ordenadas por criação decrescente.
- Buy-in aceita `m7` ou uma mesa persistida aberta, com valor exato da mesa.
  Mesa inexistente/fechada = 400 `mesa_invalida`; valor divergente = 400
  `valor_invalido`; saldo `mc` insuficiente = 400 `saldo_insuficiente`.
  Criação inválida retorna 400 `{ ok: false, erro, error }` sem inserir mesa.
- Treino abre sessão com buy-in zero, sem débito ou ledger. Cashout de treino
  fecha com payout zero, sem crédito ou ledger: fichas de treino não viram saldo.
  Criação e entrada são silenciosas, sem notificação, banner ou e-mail.
- As duas operações rodam em transação com lock da carteira
  (`SELECT ... FOR UPDATE`). Sessão de outro jogador ou inexistente = 404
  `sessao_nao_encontrada`; cashout repetido na mesma sessão = 400
  `sessao_encerrada`, sem creditar de novo. `stack` é inteiro 0..2000000.
- O grant inicial de 2.000 é histórico: linha `poker_grant` em `currency 'ea'`,
  criada pela migration 0001 e preservada. O índice único
  `idx_ledger_poker_grant_unico` passou a valer só por `(user_id, kind)`, então o
  grant continua único mesmo com a moeda renomeada. Não há notificação, banner
  ou e-mail.

## Limitações conhecidas (não são furos silenciosos)

A mesa online já é autoridade do servidor para baralho, turno, apostas e
resultado, mas o `stack` do cashout continua **informado pelo cliente**: o
servidor não persiste o resultado da mão nem reexecuta o caixa da sessão na fase
1. Com a moeda única, esse valor entra em `mc` — o saldo do site, sacável por Pix
quando o saque estiver habilitado —, então a exposição deixa de ser só de moeda
fictícia. Enquanto o cashout não for validado pelo estado da mesa, manter
saque/Pix bloqueado (`WITHDRAWALS_ENABLED` desligado, como está hoje) é
requisito de segurança: o teto `stack <= 2.000.000` não impede um cliente de
informar fichas que nunca ganhou.

O estado da mesa é por processo e em memória. A API cria a sala em `poker_rooms`;
quem serve `/ws/poker` (processo do realtime) materializa a mesa no primeiro
`poker_subscribe`. Reinício do realtime encerra as mesas; a API também mantém um
registro em memória próprio (inofensivo, mas não compartilhado). Persistir mãos e
sobreviver a restart é fase 2.

O `GET /tables/:id/state` não lê a memória local: o app faz proxy à rota interna
do realtime (`GET /internal/poker/state`, `POKER_REALTIME_URL`), que é quem
materializa a mesa e conhece a mão. Realtime fora do ar/timeout = 503
`estado_indisponivel`; o fallback local do app existe só para teste/dev e nunca
terá a mão real. A porta interna do realtime não é publicada.

A mesa da casa `m7` e o treino seguem no fluxo do cliente contra bots até a fase
2; `GET /tables` lista só salas persistidas.

## Consumidores e verificação

SDK `api.poker` em [web/src/lib/api.ts](../../../../web/src/lib/api.ts) e as
telas de `web/src/features/salas/poker`. Persistência em `db/schema/poker.ts`
(`poker_rooms` e `poker_sessions`) e `db/schema/identidade.ts` (`user_wallets.mc`,
saldo único); saldo exposto por `GET /api/wallet/balance`
([Economia](../economy/README.md)).

Verificação: [poker-rooms.test.ts](../../../test/poker-rooms.test.ts) (HTTP real,
visibilidade, validações, senha, valor calculado, treino e ocupação),
[poker-online.test.ts](../../../test/poker-online.test.ts) (mesa em memória com
relógio injetado: entrada/saída, turno, auto check/fold, redação das cartas,
showdown, side pot e `/tables` com PGlite; proxy do estado com `fetch` stub
(200/404/timeout/fallback local e 429) e
[poker-essencia.test.ts](../../../test/poker-essencia.test.ts) em
[ambiente isolado](../../../../README.md#testes-da-api) (migration 0003 fundindo
EA em `mc`, buy-in repetido, sessão órfã reembolsada, buy-in/cashout em `mc` e
recusas). PGlite não homologa concorrência real de PostgreSQL
nem as telas; o socket `/ws/poker` e seus timers reais não têm teste de rede —
a unidade injeta o relógio e chama `processarTimers` direto. O endpoint HTTP
interno do realtime (`/internal/poker/state`) também não tem teste automatizado:
o teste do proxy cobre o contrato do lado do app.
