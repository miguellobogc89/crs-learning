-- CRS Finance: devolución ligada a un gasto concreto (el Bizum de un amigo por su parte de la cena). Resta de ese
-- gasto: en su categoría y, si el gasto está en un evento, del evento.
ALTER TABLE "finance_transactions" ADD COLUMN IF NOT EXISTS "refund_of" UUID;
CREATE INDEX IF NOT EXISTS "finance_transactions_refund_idx" ON "finance_transactions" ("refund_of") WHERE "refund_of" IS NOT NULL;
