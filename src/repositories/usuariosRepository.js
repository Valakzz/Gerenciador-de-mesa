import { database } from "../config/database.js";

/**
 * Acesso à tabela `usuarios`. Só SQL: nenhuma regra de negócio aqui.
 * `senha_hash` nunca sai deste módulo, exceto em findByUsuarioWithHash (usado no login).
 */

const PUBLIC_COLUMNS = "id, usuario, nome, perfil, ativo, criado_em, atualizado_em, ultimo_login_em";

export async function findByUsuarioWithHash(usuario) {
    const result = await database.query(`SELECT ${PUBLIC_COLUMNS}, senha_hash FROM usuarios WHERE usuario = $1`, [usuario]);
    return result.rows[0] || null;
}

export async function findById(id) {
    const result = await database.query(`SELECT ${PUBLIC_COLUMNS} FROM usuarios WHERE id = $1`, [id]);
    return result.rows[0] || null;
}

export async function findHashById(id) {
    const result = await database.query("SELECT senha_hash FROM usuarios WHERE id = $1", [id]);
    return result.rows[0]?.senha_hash || null;
}

export async function list() {
    const result = await database.query(`SELECT ${PUBLIC_COLUMNS} FROM usuarios ORDER BY ativo DESC, perfil, nome`);
    return result.rows;
}

export async function countActiveAdmins(client = database) {
    const result = await client.query("SELECT COUNT(*)::int AS total FROM usuarios WHERE perfil = 'admin' AND ativo");
    return result.rows[0].total;
}

export async function count() {
    const result = await database.query("SELECT COUNT(*)::int AS total FROM usuarios");
    return result.rows[0].total;
}

export async function insert({ usuario, nome, senhaHash, perfil }, client = database) {
    const result = await client.query(`
        INSERT INTO usuarios (usuario, nome, senha_hash, perfil)
        VALUES ($1, $2, $3, $4)
        RETURNING ${PUBLIC_COLUMNS}
    `, [usuario, nome, senhaHash, perfil]);
    return result.rows[0];
}

/** Atualiza só os campos informados (nome, perfil, ativo). */
export async function update(id, fields, client = database) {
    const allowed = ["nome", "perfil", "ativo"].filter((key) => fields[key] !== undefined);
    if (!allowed.length) return findById(id);
    const sets = allowed.map((key, index) => `${key} = $${index + 2}`);
    const result = await client.query(`
        UPDATE usuarios SET ${sets.join(", ")}, atualizado_em = NOW()
        WHERE id = $1
        RETURNING ${PUBLIC_COLUMNS}
    `, [id, ...allowed.map((key) => fields[key])]);
    return result.rows[0] || null;
}

export async function updatePasswordHash(id, senhaHash, client = database) {
    await client.query("UPDATE usuarios SET senha_hash = $2, atualizado_em = NOW() WHERE id = $1", [id, senhaHash]);
}

export async function markLogin(id) {
    await database.query("UPDATE usuarios SET ultimo_login_em = NOW() WHERE id = $1", [id]);
}

/** Trava a linha do usuário dentro de uma transação (evita corrida ao desativar o último admin). */
export async function lockById(client, id) {
    const result = await client.query(`SELECT ${PUBLIC_COLUMNS} FROM usuarios WHERE id = $1 FOR UPDATE`, [id]);
    return result.rows[0] || null;
}
