-- Dados de exemplo (cardápio). Uso: npm run db:seed
-- Pode ser executado mais de uma vez: registros existentes são mantidos.

-- ============================================
-- 1. CATEGORIAS
-- ============================================

INSERT INTO categorias (id, nome, ordem, icone, ativa, entrega_direta)
VALUES
    (1, 'Lanches', 1, '🍔', TRUE, FALSE),
    (2, 'Bebidas', 2, '🥤', TRUE, TRUE),
    (3, 'Porções', 3, '🍟', TRUE, FALSE),
    (4, 'Sobremesas', 4, '🍰', TRUE, FALSE),
    (5, 'Combos', 5, '🍱', TRUE, FALSE)
ON CONFLICT (id) DO NOTHING;

-- ============================================
-- 2. CARDÁPIO
-- ============================================

INSERT INTO comidas
    (id, categoria_id, nome, descricao, preco, ativa)
VALUES
    (1, 1, 'X-Burger', 'Hambúrguer, queijo e molho especial', 15.00, TRUE),
    (2, 1, 'X-Salada', 'Hambúrguer, queijo, alface e tomate', 18.00, TRUE),
    (3, 1, 'X-Bacon', 'Hambúrguer, queijo e bacon', 22.00, TRUE),
    (4, 1, 'X-Tudo', 'Hambúrguer completo da casa', 28.00, TRUE),
    (5, 2, 'Coca-Cola Lata', 'Refrigerante em lata de 350 ml', 6.00, TRUE),
    (6, 2, 'Guaraná Lata', 'Refrigerante em lata de 350 ml', 5.00, TRUE),
    (7, 2, 'Suco de Laranja', 'Suco natural de laranja', 8.00, TRUE),
    (8, 2, 'Água Mineral', 'Garrafa de 500 ml', 3.00, TRUE),
    (9, 3, 'Batata Frita', 'Porção de batatas fritas', 16.00, TRUE),
    (10, 3, 'Onion Rings', 'Porção de anéis de cebola', 18.00, TRUE),
    (11, 4, 'Brownie', 'Brownie de chocolate', 10.00, TRUE),
    (12, 4, 'Pudim', 'Fatia de pudim de leite', 8.00, TRUE),
    (13, 5, 'Combo Individual', 'X-Burger e refrigerante', 19.00, TRUE),
    (14, 5, 'Combo Casal', 'Dois X-Burgers e duas bebidas', 38.00, TRUE),
    (15, 1, 'Hambúrguer Vegano', 'Hambúrguer vegetal', 24.00, TRUE)
ON CONFLICT (id) DO NOTHING;

-- Fotos reais (Wikimedia Commons, todas CC0/domínio público: dispensam crédito). Só preenche quem ainda não tem foto,
-- para não sobrescrever uma foto trocada pelo gerenciador.
UPDATE comidas AS c
SET foto_url = f.url
FROM (VALUES
    ('X-Burger', '/images/cardapio/x-burger.jpg'),
    ('X-Salada', '/images/cardapio/x-salada.jpg'),
    ('X-Bacon', '/images/cardapio/x-bacon.jpg'),
    ('X-Tudo', '/images/cardapio/x-tudo.jpg'),
    ('Hambúrguer Vegano', '/images/cardapio/hamburguer-vegano.jpg'),
    ('Coca-Cola Lata', '/images/cardapio/coca-cola-lata.jpg'),
    ('Guaraná Lata', '/images/cardapio/guarana-lata.jpg'),
    ('Suco de Laranja', '/images/cardapio/suco-de-laranja.jpg'),
    ('Água Mineral', '/images/cardapio/agua-mineral.jpg'),
    ('Batata Frita', '/images/cardapio/batata-frita.jpg'),
    ('Onion Rings', '/images/cardapio/onion-rings.jpg'),
    ('Brownie', '/images/cardapio/brownie.jpg'),
    ('Pudim', '/images/cardapio/pudim.jpg'),
    ('Combo Individual', '/images/cardapio/combo-individual.jpg'),
    ('Combo Casal', '/images/cardapio/combo-casal.jpg')
) AS f (nome, url)
WHERE c.nome = f.nome
  AND (c.foto_url IS NULL OR c.foto_url = '');

-- ============================================
-- 3. MESAS
-- ============================================

INSERT INTO mesas (numero)
SELECT generate_series(1, 10)
ON CONFLICT (numero) DO NOTHING;

-- Os IDs acima foram informados explicitamente; ajusta as sequências de identidade
-- para que os próximos cadastros não colidam com eles.
SELECT setval(pg_get_serial_sequence('categorias', 'id'), (SELECT MAX(id) FROM categorias));
SELECT setval(pg_get_serial_sequence('comidas', 'id'), (SELECT MAX(id) FROM comidas));
