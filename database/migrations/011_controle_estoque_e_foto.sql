-- Controle de estoque por produto: quando ligado, o pedido desconta o saldo e
-- é recusado se não houver quantidade suficiente (o produto aparece "Indisponível").
ALTER TABLE itens_estoque
    ADD COLUMN IF NOT EXISTS controla_estoque BOOLEAN NOT NULL DEFAULT FALSE;

-- Liga o controle nos produtos em que o estoque já está sendo usado:
--   * com saldo maior que zero; ou
--   * cadastrados pela tela de estoque (produto e estoque criados juntos).
-- Produtos antigos vinculados automaticamente com saldo 0 (ex.: lanches feitos na hora)
-- continuam sem controle, para não ficarem indisponíveis de repente.
UPDATE itens_estoque ie
SET controla_estoque = TRUE
FROM comidas c
WHERE c.id = ie.comida_id
  AND ie.ativo = TRUE
  AND (ie.quantidade > 0 OR ie.criado_em - c.criado_em < INTERVAL '1 minute');

-- Foto do produto (arquivo servido em /uploads/produtos/...).
ALTER TABLE comidas
    ADD COLUMN IF NOT EXISTS foto_url TEXT;
