BEGIN;

CREATE TABLE IF NOT EXISTS mesa_impressoes (
    mesa_id BIGINT PRIMARY KEY REFERENCES mesas(id) ON DELETE CASCADE,
    impresso_em TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE pagamentos_declarados
    ADD COLUMN IF NOT EXISTS valor_recebido NUMERIC(12, 2),
    ADD COLUMN IF NOT EXISTS troco NUMERIC(12, 2) NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'pagamentos_recebido_valido'
          AND conrelid = 'pagamentos_declarados'::regclass
    ) THEN
        ALTER TABLE pagamentos_declarados
            ADD CONSTRAINT pagamentos_recebido_valido CHECK (
                (forma_pagamento = 'dinheiro' AND (valor_recebido IS NULL OR valor_recebido >= valor))
                OR (forma_pagamento <> 'dinheiro' AND valor_recebido IS NULL)
            );
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'pagamentos_troco_valido'
          AND conrelid = 'pagamentos_declarados'::regclass
    ) THEN
        ALTER TABLE pagamentos_declarados
            ADD CONSTRAINT pagamentos_troco_valido CHECK (
                troco >= 0 AND (forma_pagamento = 'dinheiro' OR troco = 0)
            );
    END IF;
END $$;

COMMIT;
