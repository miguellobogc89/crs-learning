-- CRS Finance · Listas (18/12/2026): cosas que quieres comprar. Pegas el enlace del producto y la app lee su foto, su
-- precio, un nombre legible y la tienda. De momento una sola lista; las categorías vendrán después.
CREATE TABLE IF NOT EXISTS "finance_list_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "url" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "store" TEXT,
  "image_url" TEXT,
  "price" NUMERIC(14,2),
  "currency" TEXT NOT NULL DEFAULT 'EUR',
  "position" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "finance_list_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "finance_list_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "finance_list_items_price_check" CHECK ("price" IS NULL OR "price" >= 0)
);
CREATE INDEX IF NOT EXISTS "finance_list_items_user_id_idx" ON "finance_list_items"("user_id");
