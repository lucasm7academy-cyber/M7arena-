# Sala M7 (poker) — essência EA

## Fronteira HTTP

O [bootstrap](../../index.ts) monta o router em `/api/poker`. Autenticação pelo
helper compartilhado [getAuthUser](../../lib/content.ts) (cookie `m7_session` ou
Bearer).

| Arquivo / prefixo | Método e caminho relativo | Contrato |
|---|---|---|
| [routes.ts](routes.ts), `/api/poker` | `GET /rooms` | Público, identidade opcional. `{ rooms }`: mesa da casa `m7` e mesas abertas públicas; privadas aparecem somente para o dono. |
| [routes.ts](routes.ts) | `POST /rooms` | Autenticado. `{ name, sb, bb, seats, isPrivate, password?, valendoEssencia }`; devolve `{ ok, room }`. |
| [routes.ts](routes.ts) | `POST /buyin` | Autenticado. `{ roomId, buyIn, password? }`; debita EA quando aplicável e abre sessão. Devolve `{ ok, sessionId, ea }`. |
| [routes.ts](routes.ts) | `POST /cashout` | Autenticado. `{ sessionId, stack }`; credita EA e fecha a sessão. Devolve `{ ok, ea, payout }`. |
| [routes.ts](routes.ts), `/api/poker` | `GET /tables` | Público. Lobby das mesas online abertas e públicas: `{ tables }` com `{ id, name, sb, bb, buyIn, seats, ocupados, status }`. `ocupados` conta `poker_sessions` abertas por `roomId`. |
| [routes.ts](routes.ts) | `POST /tables` | Autenticado. `{ sb, bb, seats, name? }`; cria a sala pública com as mesmas faixas de blind/lugares e devolve `{ ok, tableId }`. Buy-in não vem do corpo: `100 * bb`. |

## Mesa online — autoridade do servidor (fase 1)

O jogo online (`/ws/poker`) roda em [table.ts](table.ts), com o motor copiado para
[api/src/lib/poker/engine.ts](../../lib/poker/engine.ts) (mesmas regras de
`web/src/features/salas/poker/domain/engine.ts`; o cliente mantém a cópia dele
até a fase 2). O estado mora em **memória**: reiniciar o processo do realtime
encerra as mesas e as mãos. Persistir mão/turno é fase 2; as salas e as sessões
de buy-in/cashout continuam em `poker_rooms`/`poker_sessions`.

- **Sem bots e sem espectador**: a mesa recebe só jogadores. Sentar exige
  `poker_sessions` aberta daquele usuário naquela mesa; as fichas do assento são
  o `buyIn` já debitado (não há carteira paralela). Buy-in zero (treino) não
  senta no online — treino continua no cliente.
- **Assentos fixos**: a mesa tem `seats` lugares (2..6); assento vago fica fora
  da mão. O servidor abre a mão sozinho quando há dois jogadores com fichas e
  espera ~4 s após o fim para começar a próxima.
- **Timer de turno no servidor**: `turnEndsAt` é epoch ms (`agora + 30 s`),
  recalculado a cada ação. Vencido, o servidor aplica check se for de graça e
  fold se houver aposta, e passa a vez. O cliente só desenha o prazo.
- **Saída no meio da mão**: `poker_leave` folda na hora e libera a vaga quando a
  mão termina (as fichas já apostadas seguem no pote). O cashout da sessão
  continua sendo o `POST /api/poker/cashout`.

### Protocolo `/ws/poker`

O upgrade é roteado em [realtime/index.ts](../../realtime/index.ts) depois do
mesmo handshake do resto do WebSocket (`Origin` + `m7_session`). Sem sessão a
conexão recebe 401 — aqui não há visitante.

| Sentido | Mensagem | Contrato |
|---|---|---|
| Cliente → servidor | `{ t: 'poker_subscribe', tableId }` | Assina uma sala aberta de `poker_rooms`; materializa a mesa em memória e devolve o snapshot. |
| Cliente → servidor | `{ t: 'poker_sit' }` | Senta na primeira vaga livre da mesa assinada, usando a sessão de buy-in. |
| Cliente → servidor | `{ t: 'poker_action', action }` | `action: { type: 'fold'|'check'|'call'|'bet'|'raise'|'allin', amount? }`, validada por `legalActions`; fora da vez = `poker_error: fora_da_vez`. |
| Cliente → servidor | `{ t: 'poker_leave' }` | Sai do assento (fold imediato no meio da mão). |
| Servidor → cliente | `{ t: 'poker_state', state }` | Snapshot **redigido** para aquele jogador, no subscribe e a cada mudança da mesa. |
| Servidor → cliente | `{ t: 'poker_error', erro }` | Ação ilegal, mesa cheia, sessão ausente, `rate_limited`. Não derruba a conexão. |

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

- **EA é moeda de jogo separada de MC**: nenhuma função daqui toca `mc` ou
  `mc_reservado`; EA não é sacável, não entra em reserva de sala apostada e não
  participa de Pix. O ledger usa `currency = 'ea'` e os kinds `poker_buyin`
  (amount negativo) e `poker_cashout` (amount positivo), sempre com
  `balance_after` e `ref_id` da sessão.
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
  `valor_invalido`; saldo EA insuficiente = 400 `saldo_insuficiente`.
  Criação inválida retorna 400 `{ ok: false, erro, error }` sem inserir mesa.
- Treino abre sessão com buy-in zero, sem débito ou ledger. Cashout de treino
  fecha com payout zero, sem crédito ou ledger: fichas de treino não viram EA.
  Criação e entrada são silenciosas, sem notificação, banner ou e-mail.
- As duas operações rodam em transação com lock da carteira
  (`SELECT ... FOR UPDATE`). Sessão de outro jogador ou inexistente = 404
  `sessao_nao_encontrada`; cashout repetido na mesma sessão = 400
  `sessao_encerrada`, sem creditar de novo. `stack` é inteiro 0..2000000.
- O grant inicial de 2.000 EA é SQL da migration incremental (kind
  `poker_grant`, currency `ea`, `ref_id = 'grant_inicial_2000_ea'`), idempotente
  pelo índice único parcial `idx_ledger_poker_grant_unico`. Não há notificação,
  banner ou e-mail.

## Limitações conhecidas (não são furos silenciosos)

A mesa online já é autoridade do servidor para baralho, turno, apostas e
resultado, mas o `stack` do cashout continua **informado pelo cliente**: o
servidor não persiste o resultado da mão nem reexecuta o caixa da sessão na fase
1. Como EA não é sacável e nunca vira MC, a exposição é de saldo de jogo
fictício — não há conversão financeira nem Pix nesse caminho.

O estado da mesa é por processo e em memória. A API cria a sala em `poker_rooms`;
quem serve `/ws/poker` (processo do realtime) materializa a mesa no primeiro
`poker_subscribe`. Reinício do realtime encerra as mesas; a API também mantém um
registro em memória próprio (inofensivo, mas não compartilhado). Persistir mãos e
sobreviver a restart é fase 2.

A mesa da casa `m7` e o treino seguem no fluxo do cliente contra bots até a fase
2; `GET /tables` lista só salas persistidas.

## Consumidores e verificação

SDK `api.poker` em [web/src/lib/api.ts](../../../../web/src/lib/api.ts) e as
telas de `web/src/features/salas/poker`. Persistência em `db/schema/poker.ts`
(`poker_rooms` e `poker_sessions`) e `db/schema/identidade.ts` (`user_wallets.ea`); saldo exposto
por `GET /api/wallet/balance` ([Economia](../economy/README.md)).

Verificação: [poker-rooms.test.ts](../../../test/poker-rooms.test.ts) (HTTP real,
visibilidade, validações, senha, valor calculado, treino e ocupação),
[poker-online.test.ts](../../../test/poker-online.test.ts) (mesa em memória com
relógio injetado: entrada/saída, turno, auto check/fold, redação das cartas,
showdown, side pot e `/tables` com PGlite) e
[poker-essencia.test.ts](../../../test/poker-essencia.test.ts) em
[ambiente isolado](../../../../README.md#testes-da-api) (grant idempotente,
buy-in, cashout e recusas). PGlite não homologa concorrência real de PostgreSQL
nem as telas; o socket `/ws/poker` e seus timers reais não têm teste de rede —
a unidade injeta o relógio e chama `processarTimers` direto.
