# Realtime — transporte de salas

## Responsabilidade e consumidores

[index.ts](index.ts) inicia um processo HTTP/WebSocket separado da API, com porta
interna padrão 3001. O proxy publica `/ws`. Não importe esse entrypoint como
helper de teste: ele cria servidor, conexões e timers no escopo do módulo.

O processo também atende **uma única rota HTTP interna**, na mesma porta (não
publicada): `GET /internal/poker/state?table=<id>` devolve `{ state }` com a
redação da mesa online que vive na memória deste processo (sem sessão =
espectador, nenhuma carta fechada; 400 `mesa_invalida`; 404
`mesa_nao_encontrada`). O único consumidor é o processo app, que faz proxy em
`GET /api/poker/tables/:id/state` via `POKER_REALTIME_URL` (default
`http://realtime:3001`, serviço do compose). Não é API pública: não acrescente
outras rotas HTTP a este servidor.

O serviço usa `pg` diretamente: pool para consultas e um `pg.Client` dedicado a
`LISTEN matches_channel`. A conexão LISTEN precisa chegar ao PostgreSQL, sem o
PgBouncer em transaction mode. Não importa o router de Partidas nem decide seu
Draft, resultado, escrow ou autorização HTTP.

[useSalaRealtime](../../../web/src/hooks/useSalaRealtime.ts) é o consumidor
frontend comum a [SalaMod1](../../../web/src/features/salas/README.md) e
[SalaCampeonato](../../../web/src/features/sala-campeonato/README.md).
O produtor HTTP de notificações é `notifyMatchChange` em
[match-flow](../lib/match-flow.ts); cron e serviços de sala também o consomem.

## Protocolo atual

| Sentido | Mensagem | Contrato |
|---|---|---|
| Cliente → servidor | `subscribe_match` | `matchId` aceita número público ou UUID; valida existência e associa o socket à sala. Nova assinatura substitui a anterior. |
| Servidor → cliente | `subscribed` | Confirma a sala com `matchId` numérico. |
| Servidor → cliente | `match_update` | Invalidação: normalmente leva `matchId`; após reconectar LISTEN pode vir sem id. O cliente refaz o GET autenticado da sala. |
| Cliente → servidor | `chat_send` | `body` passa por assinatura, sessão, conta, Riot ID e rate limit antes do INSERT. |
| Servidor → cliente | `chat_message` | `matchId` e `msg` com id, usuário, nome, avatar, corpo, cor e timestamp. |
| Servidor → cliente | `chat_error` | Campo `error`; não é uma resposta HTTP de Partidas. |
| Cliente/servidor | `draft_preview` | Campeão/lado efêmeros, sem persistência; exige sessão para publicar e não substitui a ação HTTP de ban/pick. |
| Servidor → cliente | `error` | Erros de JSON/assinatura e referência de sala. |

O upgrade também roteia `/ws/poker` para [poker/ws](../modules/poker/ws.ts),
depois do mesmo `Origin`/`m7_session`. Sem sessão o socket entra como espectador
(a redação nunca entrega carta fechada); sentar e agir exigem sessão. Esse socket
não pertence a este transporte de salas: o protocolo, a autoridade e a redação
das cartas estão no [README do poker](../modules/poker/README.md).

O socket transporta conteúdo de chat e prévia; somente `match_update` leva uma
invalidação sem o documento da partida. Não assumir, com base no comentário
antigo do topo do código, que todo WebSocket leva apenas o id.

## Identidade, limites e reconexão

O upgrade verifica `Origin` e resolve `m7_session`. Sem sessão válida, o socket
vira visitante: pode assinar e receber eventos, mas não publicar chat/prévia.
O serviço aplica limites globais/por IP para visitantes e por usuário autenticado.
O chat exige `users.riot_id`, recusa conta banida, aceita de 1 a 200 caracteres,
limita um envio por segundo e 40 em cinco minutos. A cor fica congelada na mensagem.

Prévia tem throttle de 150 ms; heartbeat usa ping/pong. O listener reconecta com
backoff e avisa os sockets para reler estado quando recupera o PostgreSQL.
O hook frontend refaz a assinatura, usa debounce com jitter para invalidações e
limpa a conexão ao desmontar/desabilitar.

No hook atual, `onStatusChange(true)` ocorre no `open` e `onReconnect` depois do
envio de assinatura, sem aguardar o ACK `subscribed`. Esses callbacks não provam
que o servidor já aceitou a sala. Preservar ou mudar essa semântica exige conferir
os dois consumidores, sem confundir estado de transporte com autorização.

## Relógio da mesa online

O processo também é dono das mesas online em memória. Além do `setTimeout` por
mesa em [poker/table.ts](../modules/poker/table.ts), o [index.ts](index.ts)
mantém `vigiaMesas`, um `setInterval` de 1 s que chama `processarTimers()` para
todas as mesas. A função trabalha por estado: se há mão ativa com `actor` e
`turnEndsAt` nulo (timer perdido), rearma o turno com `definirTurno`/`reagendar`
antes de tudo (`table.ts`); depois aplica check de graça ou fold nos prazos
vencidos, abre a mão seguinte após a pausa e publica `poker_state` pelos
assinantes. Repetir a chamada não duplica ação.

`vigiaMesas` roda enquanto o processo vive e usa `unref`, que apenas permite
sair sem ele segurar o event loop. O `shutdown()` atual não limpa esse
`setInterval` explicitamente: termina os clientes do `wss` comum, encerra
`authPool`/listener e chama `process.exit`. Não há promessa de cleanup explícito
dos sockets do poker; o estado das mesas existe só em memória e se perde quando
o processo termina. A existência do vigia não comprova a causa de travamentos
anteriores; não há suíte automatizada dedicada de rede/WebSocket.

## Verificação e limites

Há scripts manuais em [api/scripts](../../scripts/): `test-realtime.mjs` e
`test-guest-recebe-previa.mjs`. Exigem serviço, sessão/sala de teste e, em parte,
PostgreSQL; não participam da suíte automatizada nem foram homologados neste lote.
Não executá-los contra jogos reais. Não há suíte automatizada dedicada ao
processo/handshake/NOTIFY. Os testes backend de sala/série/Draft usam PGlite; não
validam PostgreSQL LISTEN, limites de socket, protocolo ou reconexão em rede.
Os testes DOM bloqueiam WebSocket real. Build/lint também não homologam o serviço.

Uma alteração neste contrato precisa de verificação isolada do serviço e dos
consumidores frontend. Consulte o [README do projeto](../../../README.md) para
ambiente e limites; não use produção ou contas reais como teste de transporte.
