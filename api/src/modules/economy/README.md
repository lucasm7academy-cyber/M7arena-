# Economia — carteira, compra de moeda e saques

## Fronteira HTTP

O [bootstrap](../../index.ts) monta três routers em seus prefixos públicos
existentes. Economia é consumida por Perfil, cabeçalho, Administração, Desafios
e Salas; não pertence exclusivamente a uma dessas páginas.

| Arquivo / prefixo | Método e caminho relativo | Contrato |
|---|---|---|
| [wallet-routes.ts](wallet-routes.ts), `/api/wallet` | `GET /balance` | Próprio saldo `mc` (a Essência, moeda única) e salas ativas que retêm reserva. |
| Carteira | `GET /admin/balances` | Admin/proprietario; userIds opcional, até 500 ids. |
| Carteira | `POST /admin/adjust-mc` | Somente proprietario; userId/deltaMC/motivo, recusa saldo final negativo e lança ledger. |
| [payments-routes.ts](payments-routes.ts), `/api/payments` | `GET /packages` | Catálogo público de pacotes ativos. |
| Pagamentos | `POST /mc/order` | **Desativado** (`503 funcionalidade_em_desenvolvimento`) enquanto `PAYMENTS_ENABLED` não for `true`; com o interruptor ligado, autenticado, packageId, preço/crédito do pacote no servidor. |
| Pagamentos | `POST /webhook` | Callback Mercado Pago; assinatura, consulta ao gateway e processamento idempotente no serviço (não é cortado pelo interruptor). |
| Pagamentos | `GET /:orderId/status` | Próprio pagamento; parâmetro é o paymentId interno retornado na criação. |
| [withdrawals-routes.ts](withdrawals-routes.ts), `/api/withdrawals` | `POST /` | **Desativado** (`503 funcionalidade_em_desenvolvimento`) enquanto `WITHDRAWALS_ENABLED` não for `true`; ligado, autenticado, mcAmount, snapshot Pix, débito/reserva do saque em transação. |
| Saques | `GET /mine` | Próprios pedidos, até 50 recentes. |
| Saques | `GET /admin` | Autorização pelo helper getAdminUser; fila/histórico, até 100, incluindo Pix completo. |
| Saques | `POST /:id/decide` | Administração; action paid/rejected e decisionId UUID; decisão transacional. |

## Serviços e invariantes existentes

- [pagamentos.ts](../../lib/pagamentos.ts) decide webhook;
  [mercado-pago.ts](../../lib/mercado-pago.ts) integra gateway e crédito.
  Pedido local é inserido antes de criar Pix externo; a confirmação idempotente
  registra crédito e ledger. Não confiar em preço/crédito ou status do cliente.
- [withdrawals.ts](../../lib/withdrawals.ts): 100 MC = R$1, mínimo 2000 MC,
  valor inteiro e múltiplo de 100, chave Pix cadastrada e lock de carteira.
  `withdrawal_hold` debita na solicitação; paid consolida e rejected devolve com
  `withdrawal_refund`. Não há transferência bancária automática nessa decisão.
- [escrow.ts](../../lib/escrow.ts) é o motor de reservas/pagamentos de Salas;
  [Apostas](../bets/README.md) mantém o motor dos bilhetes individuais. Ambos usam
  carteira/ledger e conservam regras próprias; não são o processamento de Pix.
- Ajuste administrativo ainda executa as escritas sequenciais do handler/helper
  atual; não presumir atomicidade global ou acrescentar transação nesta organização.
- Autenticação continua nos helpers existentes: wallet tem helper local,
  payments usa match-flow, saques usa match-flow/content. Schemas permanecem em
  `db/schema/identidade.ts` e `economia.ts`. Pix privado é mantido por Perfis.
- Moeda única: `user_wallets.mc` é a Essência (E) — o único saldo do site e a
  moeda da Sala M7. Não existe mais `ea` (a coluna foi fundida em `mc` na
  migration 0003). O buy-in/cashout do poker debita/credita `mc` com os kinds
  `poker_buyin`/`poker_cashout`; o grant inicial usa `kind 'poker_grant'`.
- Depósito e saque estão **cortados** enquanto o projeto está em
  desenvolvimento (as abas do checkout mostram o aviso de
  `web/src/features/economy/components/EmDesenvolvimento.tsx`). O bloqueio útil é
  no servidor: `POST /api/payments/mc/order` exige `PAYMENTS_ENABLED=true` e
  `POST /api/withdrawals` exige `WITHDRAWALS_ENABLED=true`; o webhook continua
  ativo para não perder confirmação de cobrança antiga. Ninguém pagou por saldo
  até aqui, por isso o saque pode ficar fechado sem passivo.

## Consumidores e verificação proporcional

[Interface de economia](../../../../web/src/features/economy/README.md), SDK
`wallet`, `payments` e `withdrawals`, PerfilContext e painel administrativo.
O termo visual E/Essência Azul é a moeda única; o nome `mc` permanece no
contrato/banco. Respostas `error`/`erro` variam entre endpoints.

Documentação pede conferência de fontes/links; imports pedem build. Alterações
funcionais selecionam `api/test/payments.test.ts`, `webhook.test.ts`,
`withdrawals.test.ts` ou `escrow.test.ts`, conforme o motor, em
[ambiente isolado](../../../../README.md#testes-da-api). Eles não homologam Pix
real nem todos os handlers. Não criar cobrança, saque ou ajuste real para testar.
