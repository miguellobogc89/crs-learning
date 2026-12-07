-- Eventos cerrados (07/12/2026): dejan de salir como previstos y de ofrecerse en «Incluir en…»; su historia se conserva.
ALTER TABLE finance_forecast_items ADD COLUMN IF NOT EXISTS closed_at timestamptz;
