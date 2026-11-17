ALTER TABLE pedidos
    ADD COLUMN IF NOT EXISTS garcom_nickname TEXT NOT NULL DEFAULT 'Não informado';
