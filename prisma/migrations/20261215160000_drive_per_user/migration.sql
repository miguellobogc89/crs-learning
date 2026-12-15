-- Google Drive pasa a ser de cada persona: el proveedor admite «google_drive:<usuario>» y la conexión existente queda
-- a nombre de quien la conectó.
ALTER TABLE "workspace_connections" DROP CONSTRAINT IF EXISTS "workspace_connections_provider_check";
ALTER TABLE "workspace_connections" ADD CONSTRAINT "workspace_connections_provider_check" CHECK ("provider" = 'google_drive' OR "provider" LIKE 'google_drive:%');
UPDATE "workspace_connections" SET "provider" = 'google_drive:' || "connected_by_user_id"
WHERE "provider" = 'google_drive' AND "connected_by_user_id" IS NOT NULL;
