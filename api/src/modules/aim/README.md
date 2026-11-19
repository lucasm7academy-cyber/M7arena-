# Mira — ranking do treino de mira

## Fronteira HTTP

O [bootstrap](../../index.ts) monta o router em `/api/aim`. A autenticação do
`POST` usa o helper compartilhado [getAuthUser](../../lib/content.ts) (cookie
`m7_session` ou Bearer), o mesmo das demais rotas.

| Arquivo / prefixo | Método e caminho relativo | Contrato |
|---|---|---|
| [routes.ts](routes.ts), `/api/aim` | `GET /leaderboard` | Público. `mode=all\|flick\|track\|precision` (default `all`; outro valor = 400 `modo_invalido`) e `limit` 1..100 (default 25, ausente/fora da faixa usa o padrão/teto). |
| [routes.ts](routes.ts) | `POST /scores` | Autenticado. `{ mode, score, accuracy, apm, combo, durationMs }`; devolve `{ ok:true, saved, row, position }`. Gravação condicional ao corte/melhora; `saved:false` não é erro. Payload inválido = 400 `dados_invalidos`. |

## Regras e invariantes

- A partida roda no cliente (`web/src/features/aim/domain/engine.ts`), mas a nota
  é **do servidor**: [service.ts](service.ts) recalcula `grade` com a mesma curva
  (SS se acc>=97 e score>=9000; S>=93; A>=86; B>=76; C>=62; senão D) e descarta
  qualquer `grade` enviada pelo cliente.
- Limites validados: `mode` na lista; `score` 0..200000; `accuracy` 0..100;
  `apm` 0..600; `combo` 0..10000; `durationMs` **1000..3600000** (1s..1h,
  inclusive), para sobrevivência encerrada por vidas, não por cronômetro. Campos inteiros
  exigem inteiro; `accuracy` aceita decimal e é arredondada para o percentual
  inteiro persistido (`accuracy_pct`). A nota é calculada sobre esse percentual
  arredondado, para grade e número exibido não divergirem.
- Ranking = **um registro por jogador** (o melhor score dele no escopo),
  ordenado por `score` desc e `created_at` asc (`DISTINCT ON (user_id)` em
  subconsulta). `name` usa `users.display_name` com fallback para a parte local
  do e-mail. `riotNick` e `riotTag` vêm de `users.riot_id` (`Nick#TAG`, após trim);
  partes ausentes saem como `null`. `avatarUrl` vem de `users.avatar_url`, ou
  `null`. `accuracy` sai com uma casa numérica (o percentual é inteiro, então
  o JSON mostra `97`); `at` é ISO.
- `GET /leaderboard` devolve `{ rows }`; cada linha contém `id` (do score,
  não do usuário), `name`, `riotNick`, `riotTag`, `avatarUrl`, `mode`, `score`,
  `accuracy`, `apm`, `grade` e `at`. Não retorna `userId` nem posição histórica
  pessoal. O POST usa a mesma projeção para `row`, incluindo Riot/avatar
  consultados no usuário, quando há gravação.
- **Gravação condicional:** `LIMITE_TOP = 20` define a consulta do top atual do
  modo antes da inserção. Se o jogador está nesse top, precisa superar
  estritamente seu score (igual/pior não grava). Sem linha nesse top, precisa
  alcançar o score do 20º; enquanto há menos de 20, o corte é zero.
  Sem melhora/corte retorna `saved:false`, `row:null` e posição atual se
  encontrado, senão `null`; não insere. Quando aceita, insere e retorna
  `saved:true`, a linha gravada e a posição do melhor score do jogador.
  Não é um histórico de toda rodada nem uma tabela fisicamente limitada a 20.
- A decisão consulta somente os 20 atuais: não verifica separadamente eventual
  recorde antigo fora do top. Empate no corte passa por `>=`, mas a ordem por
  data pode deixar a linha depois da 20ª posição. O cliente mostra
  “Fora do top 20 — a nota não entrou no ranking” em qualquer `saved:false`,
  inclusive repetição de recorde já melhor.
- `position` do `POST` é 1-based no ranking do modo enviado, considerando o
  melhor score do jogador após a inserção — não necessariamente a linha recém
  gravada. Sem gravação, usa a posição encontrada no top consultado.

## Consumidores, dependências e limites

Consumido pelo SDK `api.aim` em [web/src/lib/api.ts](../../../../web/src/lib/api.ts)
e pela [feature de treino](../../../../web/src/features/aim/README.md).
A UI expõe somente Flick e lê o **top 20**; Movimento/Precisão continuam aceitos
na API. `LIMITE_TOP` é o corte de gravação, não muda a paginação do GET:
o endpoint continua aceitando limite 1..100, padrão 25. A sala permite visitante
e bloqueia larguras menores que 768px; sem sessão não envia nota, enquanto
o POST exige autenticação. O Login suporta `next`, sem redirecionamento
obrigatório da sala. O campo legado `combo` é enviado como zero pela UI,
sem combo no jogo.
Persiste em
`db/schema/aim.ts` (`aim_scores`); não grava economia nem notificação.

Loop, canvas, som e score são do cliente. No fluxo normal, um POST autenticado
recebe o resumo ao final; visitante não envia. Não há polling da rodada,
WebSocket, cron ou escrita por frame; GET de ranking é leitura por demanda.
Retry manual pode repetir o POST. Recusa por corte não escreve no banco.

Limitação: como o score nasce no cliente, o servidor valida faixa e recalcula a
nota, mas não reexecuta a partida; não existe anti-cheat. O ranking é de treino/vaidade — não distribui
EA, MC, prêmio ou classificação de torneio. Verificação:
[aim-ranking.test.ts](../../../test/aim-ranking.test.ts) em
[ambiente isolado](../../../../README.md#testes-da-api); não homologa
anti-cheat nem navegador.
