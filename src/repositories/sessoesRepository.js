import { database } from "../config/database.js";

/**
 * Acesso à tabela `sessoes` (uma linha por login). O refresh token nunca chega aqui:
 * só o hash SHA-256 dele.
 */

export async function insert({ tokenHash, usuarioId, expiraEm, ip, userAgent }) {
    const result = await database.query(`
        INSERT INTO sessoes (token_hash, usuario_id, expira_em, ip, user_agent)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id
    `, [tokenHash, usuarioId, expiraEm, ip, userAgent]);
    return result.rows[0].id;
}

/**
 * Rotação do refresh token: troca o hash numa única instrução, só se o token
 * apresentado ainda for o atual e a sessão não tiver vencido. Retorna a sessão
 * com o usuário, ou null (token velho, reutilizado ou vencido).
 */
export async function rotate(oldTokenHash, newTokenHash) {
    const result = await database.query(`
        WITH rotated AS (
            UPDATE sessoes SET token_hash = $2, ultimo_acesso_em = NOW()
            WHERE token_hash = $1 AND expira_em > NOW()
            RETURNING id, usuario_id
        )
        SELECT r.id AS sessao_id, u.id, u.usuario, u.nome, u.perfil, u.ativo
        FROM rotated r JOIN usuarios u ON u.id = r.usuario_id
    `, [oldTokenHash, newTokenHash]);
    return result.rows[0] || null;
}

export async function deleteById(sessaoId) {
    await database.query("DELETE FROM sessoes WHERE id = $1", [sessaoId]);
}

export async function deleteByTokenHash(tokenHash) {
    await database.query("DELETE FROM sessoes WHERE token_hash = $1", [tokenHash]);
}

/** Encerra todas as sessões de um usuário (senha trocada, usuário desativado...). */
export async function deleteByUsuario(usuarioId, { exceptSessionId = null } = {}, client = database) {
    await client.query(
        "DELETE FROM sessoes WHERE usuario_id = $1 AND ($2::bigint IS NULL OR id <> $2)",
        [usuarioId, exceptSessionId]
    );
}

export async function deleteExpired() {
    await database.query("DELETE FROM sessoes WHERE expira_em <= NOW()");
}
