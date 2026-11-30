-- Cortos copiados en Kraken: el stop vive en Kraken como orden real (compra solo-reducir), no solo en la app.
ALTER TABLE "trading_mirror_legs" ADD COLUMN IF NOT EXISTS "stop_order_id" TEXT;
ALTER TABLE "trading_mirror_legs" ADD COLUMN IF NOT EXISTS "stop_price" DOUBLE PRECISION;
