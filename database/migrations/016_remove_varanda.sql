-- O mapa deixou de ter a Varanda: o salão ocupa a faixa de cima inteira e o
-- "Pé na areia" ficou maior (o mar encolheu).
--
-- * Mesas da varanda passam para o salão, com posição automática (NULL).
-- * Posições salvas do salão e da areia são reescaladas para as novas faixas,
--   para que cada mesa continue dentro da própria área.
-- * A restrição de área passa a aceitar só 'salao' e 'areia'.

ALTER TABLE mesas DROP CONSTRAINT IF EXISTS mesas_area_valida;

UPDATE mesas
   SET area = 'salao', mapa_x = NULL, mapa_y = NULL
 WHERE area = 'varanda';

-- Salão: antes x 2–48 / y 3–47; agora x 3–85 / y 9–35 (o bar fica à direita).
UPDATE mesas
   SET mapa_x = LEAST(85, GREATEST(3, ROUND(3 + (mapa_x - 2) * 82.0 / 46, 2))),
       mapa_y = LEAST(35, GREATEST(9, ROUND(9 + (mapa_y - 3) * 26.0 / 44, 2)))
 WHERE area = 'salao' AND mapa_x IS NOT NULL;

-- Areia: antes y 51–85; agora y 46–90 (x não muda).
UPDATE mesas
   SET mapa_y = LEAST(90, GREATEST(46, ROUND(46 + (mapa_y - 51) * 44.0 / 34, 2)))
 WHERE area = 'areia' AND mapa_x IS NOT NULL;

ALTER TABLE mesas ADD CONSTRAINT mesas_area_valida CHECK (area IN ('salao', 'areia'));
