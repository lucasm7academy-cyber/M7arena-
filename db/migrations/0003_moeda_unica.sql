-- MOEDA_UNICA: a antiga EA da Sala M7 vira saldo do site (mc). O valor já
-- existente é somado uma única vez e a coluna é removida. O histórico do ledger
-- (currency = 'ea') fica intacto: aquilo era EA à época e não é reescrito.
UPDATE "user_wallets" SET "mc" = "mc" + "ea", "ea" = 0;--> statement-breakpoint
DROP INDEX "idx_ledger_poker_grant_unico";--> statement-breakpoint
CREATE UNIQUE INDEX "idx_ledger_poker_grant_unico" ON "wallet_transactions" USING btree ("user_id","kind") WHERE "wallet_transactions"."kind" = 'poker_grant';--> statement-breakpoint
ALTER TABLE "user_wallets" DROP COLUMN "ea";
