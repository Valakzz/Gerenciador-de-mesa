-- Mesa desativada: some da grade, do mapa e do garçom, mas continua no banco
-- para não quebrar o histórico de pedidos e os relatórios do caixa.
-- Pode ser reativada pelo gerenciador (modo "Organizar mapa").

ALTER TABLE mesas
    ADD COLUMN IF NOT EXISTS ativa BOOLEAN NOT NULL DEFAULT TRUE;
