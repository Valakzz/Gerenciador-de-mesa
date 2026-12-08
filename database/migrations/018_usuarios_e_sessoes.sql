-- Login individual: substitui os tokens compartilhados do .env (GARCOM_TOKEN,
-- COZINHA_TOKEN, ADMIN_TOKEN) por usuários com senha e sessões no servidor.
--
--   usuarios.usuario    -> nome de login, sempre minúsculo e único.
--   usuarios.nome       -> nome exibido nas telas; para o garçom é também o
--                          responsável gravado em pedidos.garcom_nickname.
--   usuarios.senha_hash -> scrypt com sal aleatório (ver src/lib/password.js).
--                          A senha em texto nunca é gravada.
--   sessoes            -> uma linha por login. token_hash é o SHA-256 do refresh
--                          token (o token em si só existe no cookie do navegador);
--                          ele é trocado a cada renovação do JWT. Apagar a linha
--                          encerra a sessão (logout, senha trocada...).

CREATE TABLE IF NOT EXISTS usuarios (
    id BIGSERIAL PRIMARY KEY,
    usuario VARCHAR(40) NOT NULL,
    nome VARCHAR(80) NOT NULL,
    senha_hash TEXT NOT NULL,
    perfil VARCHAR(20) NOT NULL,
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ultimo_login_em TIMESTAMPTZ,
    CONSTRAINT usuarios_perfil_valido CHECK (perfil IN ('garcom', 'cozinha', 'admin')),
    CONSTRAINT usuarios_usuario_formato CHECK (usuario ~ '^[a-z0-9._-]{3,40}$'),
    CONSTRAINT usuarios_nome_preenchido CHECK (length(btrim(nome)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS usuarios_usuario_unico ON usuarios (usuario);
-- O nome identifica o garçom nos pedidos, então não pode se repetir.
CREATE UNIQUE INDEX IF NOT EXISTS usuarios_nome_unico ON usuarios (lower(nome));

CREATE TABLE IF NOT EXISTS sessoes (
    id BIGSERIAL PRIMARY KEY,
    token_hash CHAR(64) NOT NULL,
    usuario_id BIGINT NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
    criada_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expira_em TIMESTAMPTZ NOT NULL,
    ultimo_acesso_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ip VARCHAR(64),
    user_agent VARCHAR(255)
);

CREATE UNIQUE INDEX IF NOT EXISTS sessoes_token_hash_unico ON sessoes (token_hash);
CREATE INDEX IF NOT EXISTS sessoes_usuario_idx ON sessoes (usuario_id);
CREATE INDEX IF NOT EXISTS sessoes_expira_idx ON sessoes (expira_em);
