BEGIN;

CREATE TABLE IF NOT EXISTS pedidos_notificacoes (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tipo TEXT NOT NULL,
    pedido_id BIGINT NOT NULL,
    pedido_item_id BIGINT,
    mesa_numero INTEGER NOT NULL,
    garcom_nickname TEXT NOT NULL,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pedidos_notificacoes_tipo_valido
        CHECK (tipo IN ('pedido_recebido', 'pedido_pronto')),
    CONSTRAINT pedidos_notificacoes_pedido_valido
        CHECK (pedido_id > 0 AND mesa_numero > 0),
    CONSTRAINT pedidos_notificacoes_item_coerente
        CHECK ((tipo = 'pedido_recebido' AND pedido_item_id IS NULL)
            OR (tipo = 'pedido_pronto' AND pedido_item_id IS NOT NULL)),
    CONSTRAINT pedidos_notificacoes_pedido_tipo_unico UNIQUE (tipo, pedido_id)
);

COMMIT;
