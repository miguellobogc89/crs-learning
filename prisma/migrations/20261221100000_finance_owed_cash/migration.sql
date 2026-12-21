-- CRS Finance · Deudas (21/12/2026): lo que te han pagado en efectivo de un gasto compartido o de un préstamo que
-- hiciste (no deja movimiento en el banco). Resta de lo que te deben.
ALTER TABLE "finance_transactions" ADD COLUMN IF NOT EXISTS "owed_cash" NUMERIC(14,2);
