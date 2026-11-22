-- "Fechar área" no gerenciador desativa de uma vez as mesas de uma área
-- (ex.: Pé na areia num dia de chuva). Esta marca separa essas mesas das que
-- foram desativadas uma a uma, para que "Reabrir área" traga de volta só elas.

ALTER TABLE mesas
    ADD COLUMN IF NOT EXISTS fechada_com_area BOOLEAN NOT NULL DEFAULT FALSE;
