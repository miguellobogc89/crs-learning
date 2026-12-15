-- Moneda CRS: cuota mensual de cada negocio (5 €/mes = 500 CRS) y movimientos de su saldo. Se leen y escriben por
-- SQL directo (fuera del esquema de Prisma). El saldo es la suma de los movimientos.
CREATE TABLE IF NOT EXISTS "crs_subscriptions" (
  "workspace_id" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pendiente',          -- activa | pendiente | vencida | cancelada
  "provider" TEXT NOT NULL DEFAULT 'manual',           -- manual (activada a mano) | stripe…
  "price_eur" NUMERIC(10, 2) NOT NULL DEFAULT 5,
  "monthly_crs" INTEGER NOT NULL DEFAULT 500,
  "auto_renew" BOOLEAN NOT NULL DEFAULT true,
  "period_start" TIMESTAMPTZ(6),
  "period_end" TIMESTAMPTZ(6),
  "external_id" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "crs_subscriptions_pkey" PRIMARY KEY ("workspace_id")
);
CREATE TABLE IF NOT EXISTS "crs_ledger" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "workspace_id" UUID NOT NULL,
  "user_id" UUID,
  "delta" INTEGER NOT NULL,                            -- CRS: + carga, − gasto
  "kind" TEXT NOT NULL,                                -- cuota | recarga | mensaje | ajuste
  "note" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "crs_ledger_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "crs_ledger_workspace" ON "crs_ledger" ("workspace_id", "created_at");
