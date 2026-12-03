-- «Descubrir mi plan»: foto guardada del análisis (métricas, notas, fecha y versión de las reglas) (03/12/2026).
ALTER TABLE finance_settings ADD COLUMN IF NOT EXISTS plan_diagnosis jsonb;
