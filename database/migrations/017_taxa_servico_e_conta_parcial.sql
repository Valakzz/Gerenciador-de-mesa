-- Taxa de serviço (10%) e pagamentos parciais que só entram no relatório
-- quando a mesa termina de pagar.
--
--   taxa_servico  -> valor dos 10% cobrado neste fechamento (0 se o cliente não pagou).
--                    total = subtotal_bruto - desconto + taxa_servico
--   concluido_em  -> quando a conta da mesa foi quitada por completo. NULL enquanto
--                    a mesa ainda tem itens em aberto (pagamento parcial pendente):
--                    esses fechamentos ainda não aparecem no relatório do caixa.
--   conta_id      -> agrupa os fechamentos (parciais + final) de uma mesma conta;
--                    é o id do último fechamento dela.

ALTER TABLE historico_pedidos
    ADD COLUMN IF NOT EXISTS taxa_servico NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS concluido_em TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS conta_id BIGINT;

ALTER TABLE historico_pedidos DROP CONSTRAINT IF EXISTS historico_total_coerente;
ALTER TABLE historico_pedidos
    ADD CONSTRAINT historico_total_coerente CHECK (total = subtotal_bruto - desconto + taxa_servico);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'historico_taxa_servico_nao_negativa') THEN
        ALTER TABLE historico_pedidos
            ADD CONSTRAINT historico_taxa_servico_nao_negativa CHECK (taxa_servico >= 0);
    END IF;
END $$;

-- Fechamentos antigos: cada um conta como uma conta concluída, exceto os pagamentos
-- parciais de mesas que ainda têm pedidos abertos (esses concluem quando a mesa quitar).
UPDATE historico_pedidos h
   SET concluido_em = h.criado_em, conta_id = h.id
 WHERE h.concluido_em IS NULL
   AND NOT EXISTS (
       SELECT 1
       FROM historico_itens hi
       JOIN pedido_itens pi ON pi.id = hi.pedido_item_id
       JOIN pedidos p ON p.id = pi.pedido_id
       WHERE hi.historico_id = h.id AND p.status = 'aberto'
   );

CREATE INDEX IF NOT EXISTS historico_pedidos_concluido_em_idx ON historico_pedidos (concluido_em);
CREATE INDEX IF NOT EXISTS historico_pedidos_pendentes_idx
    ON historico_pedidos (mesa_id) WHERE concluido_em IS NULL;
