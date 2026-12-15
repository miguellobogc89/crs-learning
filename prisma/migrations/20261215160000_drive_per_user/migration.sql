-- Google Drive pasa a ser de cada persona: la conexión existente queda a nombre de quien la conectó.
UPDATE "workspace_connections" SET "provider" = 'google_drive:' || "connected_by_user_id"
WHERE "provider" = 'google_drive' AND "connected_by_user_id" IS NOT NULL;
