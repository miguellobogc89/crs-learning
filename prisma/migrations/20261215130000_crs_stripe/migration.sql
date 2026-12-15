-- Moneda CRS: cliente de Stripe de cada negocio (para la página de gestionar el pago).
ALTER TABLE "crs_subscriptions" ADD COLUMN IF NOT EXISTS "stripe_customer" TEXT;
CREATE INDEX IF NOT EXISTS "crs_subscriptions_external" ON "crs_subscriptions" ("external_id");
