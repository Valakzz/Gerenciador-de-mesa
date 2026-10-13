-- ============================================
-- 1. CATEGORIAS
-- ============================================

INSERT INTO categorias (id, nome, ordem, icone, ativa)
VALUES
    (1, 'Lanches', 1, '🍔', TRUE),
    (2, 'Bebidas', 2, '🥤', TRUE),
    (3, 'Porções', 3, '🍟', TRUE),
    (4, 'Sobremesas', 4, '🍰', TRUE),
    (5, 'Combos', 5, '🍱', TRUE);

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
    (15, 1, 'Hambúrguer Vegano', 'Hambúrguer vegetal', 24.00, TRUE);


