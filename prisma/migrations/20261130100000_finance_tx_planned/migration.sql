-- CRS Finance: «Es parte de un previsto». Un cargo real enlazado a un gasto previsto (finance_forecast_items) que
-- el usuario creó: el previsto se va gastando con sus cargos (lo que queda sigue previsto; si se llega o se pasa,
-- se da por cumplido).
ALTER TABLE "finance_transactions" ADD COLUMN IF NOT EXISTS "planned_id" UUID;
CREATE INDEX IF NOT EXISTS "finance_transactions_planned_idx" ON "finance_transactions" ("planned_id") WHERE "planned_id" IS NOT NULL;
