import { database } from "../config/database.js";
import { logger } from "./logger.js";

/**
 * Executa `work(client)` dentro de BEGIN/COMMIT. Qualquer erro desfaz a transação
 * e é propagado ao chamador. O client sempre é devolvido ao pool.
 */
export async function withTransaction(context, work) {
    const client = await database.connect();
    let open = false;
    try {
        await client.query("BEGIN");
        open = true;
        const result = await work(client);
        await client.query("COMMIT");
        open = false;
        return result;
    } catch (error) {
        if (open) {
            await client.query("ROLLBACK").catch((rollbackError) => {
                logger.error({ err: rollbackError, context }, "Falha ao desfazer transação");
            });
        }
        throw error;
    } finally {
        client.release();
    }
}
