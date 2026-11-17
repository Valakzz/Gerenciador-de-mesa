-- Itens de "entrega direta" (ex.: bebidas) não passam pela cozinha: são lançados
-- já como 'entregue'. Antes isso era deduzido por uma expressão regular sobre o
-- nome da categoria/produto, que gerava falsos positivos ("Picanha na chapa",
-- "X-Salsicha" e "Mousse de café" eram tratados como bebida). Agora é explícito:
--
--   categorias.entrega_direta  -> padrão para todos os produtos da categoria
--   comidas.entrega_direta     -> exceção por produto (NULL = herda da categoria)
--
-- Para ajustar manualmente:
--   UPDATE categorias SET entrega_direta = TRUE  WHERE nome = 'Bebidas';
--   UPDATE comidas    SET entrega_direta = FALSE WHERE nome = 'Chá da casa (preparado)';

ALTER TABLE categorias
    ADD COLUMN IF NOT EXISTS entrega_direta BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE comidas
    ADD COLUMN IF NOT EXISTS entrega_direta BOOLEAN;

-- Preenchimento inicial, com palavras inteiras (\m e \M) para evitar os falsos positivos.
UPDATE categorias
SET entrega_direta = TRUE
WHERE entrega_direta = FALSE
  AND nome ~* '\m(bebidas?|refrigerantes?|drinks?|drinques?|sucos?|sumos?|[áa]guas?|cervejas?|chopps?|chopes?|vinhos?|destilados?|coquetel|coquet[ée]is|caf[ée]s?|ch[áa]s?|milk ?shakes?|vitaminas?|limonadas?|energ[ée]ticos?|n[ãa]o alco[óo]lic[oa]s?)\M';

-- Produtos de bebida fora de uma categoria de bebidas (exceto combos, que têm preparo).
UPDATE comidas c
SET entrega_direta = TRUE
FROM categorias cat
WHERE c.categoria_id = cat.id
  AND c.entrega_direta IS NULL
  AND cat.entrega_direta = FALSE
  AND cat.nome !~* 'combo'
  AND c.nome ~* '\m(refrigerantes?|sucos?|[áa]gua mineral|cervejas?|chopps?|chopes?|vinhos?|coca[- ]?cola|guaran[áa]|limonadas?|energ[ée]ticos?)\M';

-- A versão anterior marcava bebidas abertas como entregues durante as leituras.
-- Faz isso uma última vez para que nenhum item de entrega direta fique preso na fila da cozinha.
UPDATE pedido_itens pi
SET status_preparo = 'entregue'
FROM pedidos p, comidas c
LEFT JOIN categorias cat ON cat.id = c.categoria_id
WHERE pi.pedido_id = p.id
  AND pi.comida_id = c.id
  AND p.status = 'aberto'
  AND pi.status_preparo IN ('pendente', 'em_preparo', 'pronto')
  AND COALESCE(c.entrega_direta, cat.entrega_direta, FALSE);
