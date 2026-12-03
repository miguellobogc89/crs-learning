-- Contexto de cada entrada de un agente (mercado, señal, cartera) para que los agentes aprendan de sus resultados.
ALTER TABLE "trading_positions" ADD COLUMN IF NOT EXISTS "features" JSONB;
