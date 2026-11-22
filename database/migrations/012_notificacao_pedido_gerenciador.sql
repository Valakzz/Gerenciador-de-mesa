-- Novo aviso para os garçons: pedido lançado pelo gerenciador (admin).
-- Antes, pedidos do gerenciador não apitavam para nenhum garçom, porque o aviso de
-- "pedido pronto" só ia para o garçom dono do pedido (e o dono era "Administração").
ALTER TABLE pedidos_notificacoes DROP CONSTRAINT IF EXISTS pedidos_notificacoes_tipo_valido;
ALTER TABLE pedidos_notificacoes ADD CONSTRAINT pedidos_notificacoes_tipo_valido
    CHECK (tipo IN ('pedido_recebido', 'pedido_pronto', 'pedido_gerenciador'));

ALTER TABLE pedidos_notificacoes DROP CONSTRAINT IF EXISTS pedidos_notificacoes_item_coerente;
ALTER TABLE pedidos_notificacoes ADD CONSTRAINT pedidos_notificacoes_item_coerente
    CHECK ((tipo IN ('pedido_recebido', 'pedido_gerenciador') AND pedido_item_id IS NULL)
        OR (tipo = 'pedido_pronto' AND pedido_item_id IS NOT NULL));
