# Mira — ranking do treino de mira

## Fronteira HTTP

O [bootstrap](../../index.ts) monta o router em `/api/aim`. A autenticação do
`POST` usa o helper compartilhado [getAuthUser](../../lib/content.ts) (cookie
`m7_session` ou Bearer), o mesmo das demais rotas.

| Arquivo / prefixo | Método e caminho relativo | Contrato |
|---|---|---|
| [routes.ts](routes.ts), `/api/aim` | `GET /leaderboard` | Público. `mode=all\|flick\|track\|precision` (default `all`; outro valor = 400 `modo_invalido`) e `limit` 1..100 (default 25, ausente/fora da faixa usa o padrão/teto). |
| [routes.ts](routes.ts) | `POST /scores` | Autenticado. `{ mode, score, accuracy, apm, combo, durationMs, hits, misses, expired, viewport?, telemetria? }`; devolve `{ ok:true, saved, row, position }`. Gravação condicional ao corte/melhora; `saved:false` não é erro. Payload malformado = 400 `dados_invalidos`; partida que não fecha = 400 `partida_incoerente` + `motivo`. |

## Regras e invariantes

- A partida roda no cliente (`web/src/features/aim/domain/engine.ts`), mas a nota
  é **do servidor**: [service.ts](service.ts) recalcula `grade` com a mesma curva
  (SS se acc>=97 e score>=9000; S>=93; A>=86; B>=76; C>=62; senão D) e descarta
  qualquer `grade` enviada pelo cliente.
- Limites validados: `mode` na lista; `score` 0..200000; `accuracy` 0..100;
  `apm` 0..600; `combo` 0..10000; `durationMs` **1000..3600000** (1s..1h,
  inclusive), para sobrevivência encerrada por vidas, não por cronômetro; `hits`,
  `misses` e `expired` inteiros ≥ 0 (obrigatórios) e `telemetria`/`viewport`, quando
  enviados, numéricos com no máximo 400 amostras por série. Campos inteiros
  exigem inteiro; `accuracy` aceita decimal e é arredondada para o percentual
  inteiro persistido (`accuracy_pct`). A nota é calculada sobre esse percentual
  arredondado, para grade e número exibido não divergirem.
- **Coerência da partida** ([service.ts](service.ts), `validarCoerencia`): depois
  da checagem estrutural e antes da gravação, o resumo precisa fechar com o que o
  motor do cliente consegue produzir. Recusa com 400
  `{ error: "partida_incoerente", motivo }` e não grava nada:

  | Regra | Checagem | Motivo |
  |---|---|---|
  | 1. Contagem | `hits`, `misses`, `expired` inteiros ≥ 0; `hits+misses+expired > 0`; `hits ≤ 20000` | `contagem_vazia`, `hits_acima_do_limite` |
  | 2. Score × acertos | `50×hits ≤ score ≤ 300×hits` (só existem janelas 300/100/50) | `score_fora_da_faixa` |
  | 3. Acerto | `\|accuracy − 100×hits/(hits+misses+expired)\| ≤ 2` (arredondamento) | `accuracy_inconsistente` |
  | 4. Vidas | `misses+expired ≤ 5 + floor(hits/20) + 1` (5 iniciais, 1 por faixa de 20, +1 de tolerância) | `vidas_excedidas` |
  | 5. Duração | `durationMs ≥ hits×60` (~1 acerto/segundo; abaixo é script) | `duracao_curta` |
  | 6. APM | `\|apm − 60×hits/(durationMs/1000)\| ≤ max(5, 8% de apm)` | `apm_inconsistente` |
  | 7. Telemetria | `intervalos.length ≥ hits−5` e média ≥ 55 ms; `distancias.length ≥ hits−6` e média ≥ `0,08×diagonal`; `800 ≤ diagonal ≤ 4000` | `telemetria_intervalos`, `telemetria_distancias`, `telemetria_diagonal` |
  | 8. Viewport | `w ≥ 640` e `h ≥ 360` | `viewport_pequeno` |

  A ordem é a da tabela (duração antes do APM): com `apm ≤ 600` uma rodada curta
  demais também estouraria o APM, e `duracao_curta` diz o que aconteceu. As regras
  são consistência interna do resumo — o servidor continua sem reexecutar a
  partida (ver limites abaixo). `viewport` e `telemetria` são opcionais no
  contrato: quando ausentes, só as regras 1–6 valem; quando presentes, valem
  integralmente. Como as séries têm teto de 400 amostras e precisam cobrir
  `hits−5`, a telemetria só é verificável em rodadas de até ~405 acertos; acima
  disso o cliente não a envia.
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
Retry manual pode repetir o POST. Recusa por corte não escreve no banco. `hits`,
`misses`, `expired`, `viewport` e `telemetria` **não são persistidos**: existem só
para a checagem de coerência, que é descartada depois da validação — por isso não
há coluna nem migration.

Limitação: como o score nasce no cliente, o servidor valida faixa, recusa resumo
incoerente e recalcula a nota, mas não reexecuta a partida. A coerência pega
payload grosseiro (score incompatível com os acertos, APM, duração ou vidas
impossíveis, telemetria de janela minimizada, viewport pequeno); não é prova
contra quem fabrica um resumo que fecha internamente — não existe anti-cheat
forte. O ranking é de treino/vaidade — não distribui
EA, MC, prêmio ou classificação de torneio. Verificação:
[aim-ranking.test.ts](../../../test/aim-ranking.test.ts) em
[ambiente isolado](../../../../README.md#testes-da-api); não homologa
anti-cheat nem navegador.
