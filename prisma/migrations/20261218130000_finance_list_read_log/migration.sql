-- CRS Finance · Listas: la última lectura de cada enlace (qué devolvió cada intento y cuándo), para ver qué tienda
-- bloquea y en qué paso.
ALTER TABLE "finance_list_items" ADD COLUMN IF NOT EXISTS "read_log" JSONB;
