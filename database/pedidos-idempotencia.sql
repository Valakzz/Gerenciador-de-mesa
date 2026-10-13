CREATE TABLE IF NOT EXISTS pedidos_requisicoes (
    chave UUID PRIMARY KEY,
    fingerprint CHAR(64) NOT NULL,
    resposta JSONB,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
