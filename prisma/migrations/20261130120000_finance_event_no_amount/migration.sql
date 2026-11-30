-- CRS Finance: un evento (previsto) puede no tener importe (solo agrupa sus gastos). El resto, como antes: > 0.
ALTER TABLE "finance_forecast_items" DROP CONSTRAINT IF EXISTS "finance_forecast_items_amount_check";
ALTER TABLE "finance_forecast_items" ADD CONSTRAINT "finance_forecast_items_amount_check" CHECK (amount > 0 OR (amount = 0 AND source = 'previsto'));
