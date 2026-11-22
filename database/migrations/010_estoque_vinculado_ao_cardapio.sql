-- Estoque e cardápio passam a ser a mesma lista:
--   * cada produto do cardápio (comidas) tem um registro de estoque vinculado (comida_id);
--   * itens sem comida_id continuam existindo como insumos (não aparecem no cardápio).
-- Os registros de estoque dos produtos são criados automaticamente pela aplicação
-- (ao listar o estoque), então produtos cadastrados por SQL/seed também aparecem.

ALTER TABLE itens_estoque
    ADD COLUMN IF NOT EXISTS comida_id BIGINT REFERENCES comidas(id) ON DELETE RESTRICT;

-- No máximo um registro de estoque ativo por produto.
CREATE UNIQUE INDEX IF NOT EXISTS itens_estoque_comida_ativa_idx
    ON itens_estoque (comida_id) WHERE ativo = TRUE AND comida_id IS NOT NULL;

-- O nome único passa a valer só para insumos (o nome do produto vem do cardápio).
DROP INDEX IF EXISTS itens_estoque_nome_ativo_idx;
CREATE UNIQUE INDEX IF NOT EXISTS itens_estoque_insumo_nome_ativo_idx
    ON itens_estoque (lower(nome)) WHERE ativo = TRUE AND comida_id IS NULL;

-- Bebidas que dependem de preparo (suco, caipirinha, drinks...) estavam herdando
-- "entrega direta" da categoria Bebidas e não iam para a cozinha. Marca como
-- "tem preparo" só os produtos que ainda herdavam da categoria. Depois disso, o
-- ajuste é feito por produto na tela de estoque ("Tem preparo / vai para a cozinha").
UPDATE comidas c
SET entrega_direta = FALSE
FROM categorias cat
WHERE cat.id = c.categoria_id
  AND cat.entrega_direta = TRUE
  AND c.entrega_direta IS NULL
  AND c.nome ~* '\m(sucos?|caipirinhas?|caipiroskas?|caipivodkas?|drinks?|vitaminas?|smoothies?|milk ?shakes?)\M';
