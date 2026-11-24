import { httpError } from "../lib/errors.js";

/** Unidades de uma linha `pi` já pagas em algum fechamento. */
export const PAID_QTY = "COALESCE((SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id), 0)";

/** Unidades de uma linha `pi` ainda em aberto (nem pagas, nem canceladas). */
export const OPEN_QTY = `(pi.quantidade - pi.quantidade_cancelada - ${PAID_QTY})`;

export async function getTableAndLock(client, mesaId) {
    const result = await client.query("SELECT * FROM mesas WHERE id = $1 FOR UPDATE", [mesaId]);
    if (!result.rows[0]) throw httpError("Mesa não encontrada", 404);
    return result.rows[0];
}

export async function hasOpenItems(queryable, mesaId) {
    const result = await queryable.query(`
        SELECT EXISTS (
            SELECT 1
            FROM pedidos p
            JOIN pedido_itens pi ON pi.pedido_id = p.id
            WHERE p.mesa_id = $1
              AND p.status = 'aberto'
              AND pi.status_preparo <> 'cancelado'
              AND ${OPEN_QTY} > 0
        ) AS ocupada
    `, [mesaId]);
    return result.rows[0].ocupada;
}

/**
 * Recalcula o status da mesa a partir dos itens em aberto. Se ela ficar livre,
 * limpa a impressão e conclui a conta: os pagamentos parciais pendentes passam
 * a contar no relatório do caixa, agrupados como uma conta só.
 */
export async function setMesaStatusFromOpenOrders(client, mesaId) {
    const status = (await hasOpenItems(client, mesaId)) ? "ocupada" : "livre";
    await client.query("UPDATE mesas SET status = $1 WHERE id = $2", [status, mesaId]);
    if (status === "livre") {
        await client.query("DELETE FROM mesa_impressoes WHERE mesa_id = $1", [mesaId]);
        await client.query(`
            UPDATE historico_pedidos h
               SET concluido_em = CURRENT_TIMESTAMP, conta_id = pendentes.ultimo_id
              FROM (SELECT MAX(id) AS ultimo_id FROM historico_pedidos
                    WHERE mesa_id = $1 AND concluido_em IS NULL) pendentes
             WHERE h.mesa_id = $1 AND h.concluido_em IS NULL
        `, [mesaId]);
    }
    return status;
}

/** Fecha (se houve pagamento) ou cancela um pedido que não tem mais unidades em aberto. */
export async function finalizeOrderIfNoOpenItems(client, orderId) {
    const openItems = await client.query(`
        SELECT EXISTS (
            SELECT 1 FROM pedido_itens pi
            WHERE pi.pedido_id = $1 AND pi.status_preparo <> 'cancelado'
              AND ${OPEN_QTY} > 0
        ) AS has_open_items
    `, [orderId]);
    if (openItems.rows[0].has_open_items) return null;

    const lastHistory = await client.query(`
        SELECT hi.historico_id
        FROM historico_itens hi JOIN pedido_itens pi ON pi.id = hi.pedido_item_id
        WHERE pi.pedido_id = $1
        ORDER BY hi.historico_id DESC
        LIMIT 1
    `, [orderId]);
    if (lastHistory.rows[0]) {
        await client.query(
            "UPDATE pedidos SET status = 'fechado', historico_id = $1 WHERE id = $2 AND status = 'aberto'",
            [lastHistory.rows[0].historico_id, orderId]
        );
        return "fechado";
    }

    await client.query(`
        UPDATE pedidos SET status = 'cancelado', cancelado_em = COALESCE(cancelado_em, CURRENT_TIMESTAMP)
        WHERE id = $1 AND status = 'aberto'
    `, [orderId]);
    return "cancelado";
}

/**
 * Reserva uma chave idempotente na tabela indicada. Retorna `null` quando a
 * reserva é nova; caso contrário, retorna a resposta gravada anteriormente.
 */
export async function reserveIdempotencyKey(client, table, key, fingerprint, conflictMessage, pendingMessage) {
    const reservation = await client.query(`
        INSERT INTO ${table} (chave, fingerprint, resposta)
        VALUES ($1, $2, NULL)
        ON CONFLICT (chave) DO NOTHING
        RETURNING chave
    `, [key, fingerprint]);
    if (reservation.rows.length) return null;

    const previous = await client.query(`SELECT fingerprint, resposta FROM ${table} WHERE chave = $1 FOR UPDATE`, [key]);
    if (!previous.rows[0]) throw new Error("Não foi possível recuperar a requisição idempotente");
    if (previous.rows[0].fingerprint !== fingerprint) throw httpError(conflictMessage, 409);
    if (!previous.rows[0].resposta) throw httpError(pendingMessage, 409);
    return previous.rows[0].resposta;
}

export async function storeIdempotentResponse(client, table, key, body) {
    await client.query(`UPDATE ${table} SET resposta = $1::jsonb WHERE chave = $2`, [JSON.stringify(body), key]);
}
