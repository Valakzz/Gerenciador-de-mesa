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
