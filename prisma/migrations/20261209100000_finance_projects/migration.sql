-- CRS Finance: proyectos (09/12/2026). Como un evento, pero sin fecha de fin: agrupa gastos de varios meses (la
-- reforma, montar un negocio) hasta que se cierra. Sus gastos siguen contando en su categoría y en su mes; el
-- proyecto solo los agrupa. «amount» es el presupuesto al mes (0 = sin presupuesto) y «merchant_keys», los comercios
-- cuyos cargos entran solos cada mes (Vercel, Anthropic…).
ALTER TABLE "finance_forecast_items" DROP CONSTRAINT IF EXISTS "finance_forecast_items_source_check";
ALTER TABLE "finance_forecast_items" ADD CONSTRAINT "finance_forecast_items_source_check" CHECK ("source" = ANY (ARRAY['manual'::text, 'suggested'::text, 'previsto'::text, 'proyecto'::text]));
ALTER TABLE "finance_forecast_items" DROP CONSTRAINT IF EXISTS "finance_forecast_items_amount_check";
ALTER TABLE "finance_forecast_items" ADD CONSTRAINT "finance_forecast_items_amount_check" CHECK (amount > 0 OR (amount = 0 AND source IN ('previsto', 'proyecto')));
ALTER TABLE "finance_forecast_items" ADD COLUMN IF NOT EXISTS "merchant_keys" TEXT[] NOT NULL DEFAULT '{}';
