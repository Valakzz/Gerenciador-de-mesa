CREATE TABLE IF NOT EXISTS caixa_fechamentos (
    chave UUID PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    resposta JSONB,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
