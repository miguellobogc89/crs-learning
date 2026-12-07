-- «Dividir» un gasto (07/12/2026): la parte que te debe otra persona no computa como gasto tuyo hasta que te la paga
-- (su Bizum se enlaza como devolución) o la asumes tú.
ALTER TABLE finance_transactions ADD COLUMN IF NOT EXISTS owed_amount numeric(14,2), ADD COLUMN IF NOT EXISTS owed_by text;
