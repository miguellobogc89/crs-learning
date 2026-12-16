-- Tipos de documento sin tabla que el negocio decide dejar en «Otros documentos» (no se vuelve a preguntar).
CREATE TABLE IF NOT EXISTS "intake_type_decisions" (
  "workspace_id" UUID NOT NULL,
  "familia" TEXT NOT NULL,
  "tipo" TEXT NOT NULL,
  "subtipo" TEXT NOT NULL DEFAULT '',
  "decision" TEXT NOT NULL DEFAULT 'otros',
  "decided_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "intake_type_decisions_pkey" PRIMARY KEY ("workspace_id", "familia", "tipo", "subtipo")
);
