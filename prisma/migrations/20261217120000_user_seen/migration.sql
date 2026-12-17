-- Lo que cada persona ya ha visto (puntos azules de novedades): secciones («documentacion», «analitica») y documentos («doc:<id>»).
CREATE TABLE IF NOT EXISTS "user_seen" (
  "user_id" UUID NOT NULL,
  "workspace_id" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "user_seen_pkey" PRIMARY KEY ("user_id", "workspace_id", "key")
);
