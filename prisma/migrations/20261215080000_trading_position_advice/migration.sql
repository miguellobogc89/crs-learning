-- Gestor de posiciones abiertas: qué haría con cada corto (mantener, aumentar o cerrar), por qué y qué pasó después.
-- Solo opina: no mueve nada. Se lee y escribe por SQL directo (fuera del esquema de Prisma) para que, sin esta
-- migración, todo lo demás siga funcionando. Una fila por posición y decisión (la primera vez que la toma).
CREATE TABLE IF NOT EXISTS "trading_position_advice" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "position_id" UUID NOT NULL,
  "agent" TEXT NOT NULL,
  "symbol" TEXT NOT NULL,
  "decided_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "rule" TEXT NOT NULL,
  "advice" TEXT NOT NULL,
  "reason" TEXT,
  "price" DOUBLE PRECISION NOT NULL,
  "inputs" JSONB NOT NULL,
  "exit_price" DOUBLE PRECISION,
  "diff_eur" DOUBLE PRECISION,
  "correct" BOOLEAN,
  "evaluated_at" TIMESTAMPTZ(6),
  CONSTRAINT "trading_position_advice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "trading_position_advice_once" UNIQUE ("position_id", "advice")
);
CREATE INDEX IF NOT EXISTS "trading_position_advice_decided" ON "trading_position_advice" ("decided_at");
