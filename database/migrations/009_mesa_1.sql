-- Bases antigas começavam a numeração pela Mesa 2 (a Mesa 1 nunca existiu).
-- Cria a Mesa 1 livre quando já existem outras mesas e ela está faltando.
-- Não renumera as mesas existentes: pedidos e histórico continuam apontando
-- para os mesmos números que o salão já usa.
INSERT INTO mesas (numero, status)
SELECT 1, 'livre'
WHERE EXISTS (SELECT 1 FROM mesas)
  AND NOT EXISTS (SELECT 1 FROM mesas WHERE numero = 1);
