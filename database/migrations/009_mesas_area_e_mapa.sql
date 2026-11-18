-- Área e posição de cada mesa no mapa do gerenciador.
--
--   area            -> 'salao', 'varanda' ou 'areia' (agrupa a grade e o mapa)
--   mapa_x, mapa_y  -> centro da mesa em % da planta (0 a 100). NULL = posição
--                      automática dentro da área, até alguém arrastar a mesa.
--   formato         -> desenho no mapa: 'quadrada', 'redonda' ou 'retangular'

ALTER TABLE mesas
    ADD COLUMN IF NOT EXISTS area TEXT NOT NULL DEFAULT 'salao',
    ADD COLUMN IF NOT EXISTS mapa_x NUMERIC(5, 2),
    ADD COLUMN IF NOT EXISTS mapa_y NUMERIC(5, 2),
    ADD COLUMN IF NOT EXISTS formato TEXT NOT NULL DEFAULT 'quadrada';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mesas_area_valida') THEN
        ALTER TABLE mesas ADD CONSTRAINT mesas_area_valida
            CHECK (area IN ('salao', 'varanda', 'areia'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mesas_formato_valido') THEN
        ALTER TABLE mesas ADD CONSTRAINT mesas_formato_valido
            CHECK (formato IN ('quadrada', 'redonda', 'retangular'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mesas_posicao_valida') THEN
        ALTER TABLE mesas ADD CONSTRAINT mesas_posicao_valida CHECK (
            (mapa_x IS NULL AND mapa_y IS NULL)
            OR (mapa_x BETWEEN 0 AND 100 AND mapa_y BETWEEN 0 AND 100)
        );
    END IF;
END $$;
