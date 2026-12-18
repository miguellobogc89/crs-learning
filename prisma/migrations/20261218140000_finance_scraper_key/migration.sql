-- CRS Finance · Listas: clave de ScraperAPI (cifrada) para leer tiendas que bloquean a los servidores (Leroy Merlin).
ALTER TABLE "finance_settings" ADD COLUMN IF NOT EXISTS "scraper_key_enc" TEXT;
