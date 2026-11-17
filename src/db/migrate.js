import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MIGRATIONS_DIRECTORY = fileURLToPath(new URL("../../database/migrations/", import.meta.url));
const MIGRATION_FILE = /^\d{3}_[a-z0-9_]+\.sql$/;
// Chave arbitrária fixa: impede que dois processos apliquem migrations ao mesmo tempo.
const ADVISORY_LOCK_KEY = 4815162342;

export async function listMigrationFiles(directory = MIGRATIONS_DIRECTORY) {
    const files = (await readdir(directory)).filter((file) => file.endsWith(".sql"));
    const invalid = files.filter((file) => !MIGRATION_FILE.test(file));
    if (invalid.length) {
        throw new Error(`Nome de migration inválido (use NNN_descricao.sql): ${invalid.join(", ")}`);
    }
    return files.sort();
}

/** Migrations existentes em disco que ainda não foram aplicadas no banco (sem alterar nada). */
export async function listPendingMigrations(pool, { directory = MIGRATIONS_DIRECTORY } = {}) {
    const files = await listMigrationFiles(directory);
    const table = await pool.query("SELECT to_regclass('public.schema_migrations') AS name");
    if (!table.rows[0].name) return files;
    const applied = new Set((await pool.query("SELECT nome FROM schema_migrations")).rows.map((row) => row.nome));
    return files.filter((file) => !applied.has(file));
}

/**
 * Aplica, em ordem, as migrations ainda não registradas em `schema_migrations`.
 * Cada arquivo roda na própria transação; se falhar, nada dele é aplicado.
 */
export async function runMigrations(pool, { directory = MIGRATIONS_DIRECTORY, log = () => {} } = {}) {
    const client = await pool.connect();
    try {
        await client.query("SELECT pg_advisory_lock($1)", [ADVISORY_LOCK_KEY]);
        await client.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                nome TEXT PRIMARY KEY,
                aplicada_em TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);
        const applied = new Set((await client.query("SELECT nome FROM schema_migrations")).rows.map((row) => row.nome));
        const pending = (await listMigrationFiles(directory)).filter((file) => !applied.has(file));
        for (const file of pending) {
            const sql = await readFile(path.join(directory, file), "utf8");
            try {
                await client.query("BEGIN");
                await client.query(sql);
                await client.query("INSERT INTO schema_migrations (nome) VALUES ($1)", [file]);
                await client.query("COMMIT");
                log(`Migration aplicada: ${file}`);
            } catch (error) {
                await client.query("ROLLBACK").catch(() => {});
                error.message = `Falha na migration ${file}: ${error.message}`;
                throw error;
            }
        }
        if (!pending.length) log("Banco de dados já está atualizado.");
        return pending;
    } finally {
        await client.query("SELECT pg_advisory_unlock($1)", [ADVISORY_LOCK_KEY]).catch(() => {});
        client.release();
    }
}
