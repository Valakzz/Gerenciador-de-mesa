import { database } from "../config/database.js";
import { httpError } from "../lib/errors.js";
import { withTransaction } from "../lib/transaction.js";
import { getTableAndLock, hasOpenItems, OPEN_QTY } from "./orderState.js";

export async function createMesa(numero) {
    // Número de mesa desativada: reativa a mesma mesa em vez de deixar um buraco na numeração.
    const reactivated = await database.query(`
        UPDATE mesas SET ativa = TRUE, fechada_com_area = FALSE, status = 'livre'
        WHERE numero = $1 AND NOT ativa
        RETURNING *
    `, [numero]);
    if (reactivated.rows[0]) return { ...reactivated.rows[0], reativada: true };
    try {
        const result = await database.query(
            "INSERT INTO mesas (numero, status) VALUES ($1, 'livre') RETURNING *",
            [numero]
        );
        return result.rows[0];
    } catch (error) {
        if (error.code === "23505") throw httpError("Já existe uma mesa com esse número", 409);
        throw error;
    }
}

/** Lista as mesas com totais em aberto e o estado visual usado pelo mapa do salão. */
export async function listMesas() {
    const result = await database.query(`
        WITH activity AS (
            SELECT p.mesa_id,
                   COALESCE(SUM(${OPEN_QTY}), 0)::int AS item_count,
                   COALESCE(SUM(pi.preco_unitario_snapshot * ${OPEN_QTY}), 0)::numeric(12, 2) AS total,
                   MAX(p.criado_em) FILTER (WHERE ${OPEN_QTY} > 0) AS ultimo_pedido,
                   MAX((
                       SELECT MAX(h.criado_em) FROM pedido_itens paid_item
                       JOIN historico_itens hi ON hi.pedido_item_id = paid_item.id
                       JOIN historico_pedidos h ON h.id = hi.historico_id
                       WHERE paid_item.pedido_id = p.id
                   )) AS parcial_em
            FROM pedidos p
            JOIN pedido_itens pi ON pi.pedido_id = p.id
            WHERE p.status = 'aberto' AND pi.status_preparo <> 'cancelado'
            GROUP BY p.mesa_id
        )
        SELECT m.*,
               COALESCE(a.item_count, 0) AS itens_abertos,
               COALESCE(a.total, 0)::numeric(12, 2) AS total_aberto,
               -- Pagamentos parciais da conta atual (ainda não quitada).
               COALESCE((
                   SELECT SUM(h.total) FROM historico_pedidos h
                   WHERE h.mesa_id = m.id AND h.concluido_em IS NULL
               ), 0)::numeric(12, 2) AS total_pago_parcial,
               a.ultimo_pedido,
               CASE WHEN a.ultimo_pedido IS NULL THEN NULL
                   ELSE FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - a.ultimo_pedido)) / 60)::int
               END AS minutos_sem_pedido,
               -- Impressão e pagamento parcial só valem enquanto não houver pedido mais novo:
               -- um pedido feito depois deixa a mesa "ocupada" (verde) de novo.
               COALESCE(a.item_count > 0 AND a.parcial_em >= a.ultimo_pedido, FALSE) AS fechamento_parcial,
               COALESCE(a.item_count > 0 AND imp.impresso_em >= a.ultimo_pedido, FALSE) AS conta_impressa,
               CASE
                   WHEN a.item_count > 0 AND (imp.impresso_em >= a.ultimo_pedido OR a.parcial_em >= a.ultimo_pedido)
                       THEN 'fechamento_pendente'
                   WHEN a.item_count > 0 AND a.ultimo_pedido <= CURRENT_TIMESTAMP - INTERVAL '30 minutes'
                       THEN 'inativa'
                   WHEN a.item_count > 0 THEN 'ocupada'
                   ELSE 'livre'
               END AS estado_visual
        FROM mesas m
        LEFT JOIN activity a ON a.mesa_id = m.id
        LEFT JOIN mesa_impressoes imp ON imp.mesa_id = m.id
        WHERE m.ativa
        ORDER BY m.numero
    `);
    return result.rows.map((row) => ({
        ...row,
        mapa_x: row.mapa_x === null ? null : Number(row.mapa_x),
        mapa_y: row.mapa_y === null ? null : Number(row.mapa_y),
        itens_abertos: Number(row.itens_abertos),
        total_aberto: Number(row.total_aberto),
        total_pago_parcial: Number(row.total_pago_parcial),
        minutos_sem_pedido: row.minutos_sem_pedido === null ? null : Number(row.minutos_sem_pedido)
    }));
}

/** Registra que a conta foi impressa (sem fechá-la), após validar os itens selecionados. */
export async function markBillPrinted(mesaId, itemIds) {
    return withTransaction("registro de impressão", async (client) => {
        await getTableAndLock(client, mesaId);
        const matchingItems = await client.query(`
            SELECT pi.id
            FROM pedido_itens pi
            JOIN pedidos p ON p.id = pi.pedido_id
            WHERE p.mesa_id = $1 AND p.status = 'aberto'
              AND pi.id = ANY($2::bigint[])
              AND pi.status_preparo <> 'cancelado'
              AND ${OPEN_QTY} > 0
            FOR UPDATE OF p, pi
        `, [mesaId, itemIds]);
        if (matchingItems.rows.length !== itemIds.length) {
            throw httpError("Um ou mais itens selecionados não pertencem à conta aberta", 409);
        }
        await client.query(`
            INSERT INTO mesa_impressoes (mesa_id, impresso_em)
            VALUES ($1, CURRENT_TIMESTAMP)
            ON CONFLICT (mesa_id) DO UPDATE SET impresso_em = EXCLUDED.impresso_em
        `, [mesaId]);
        return { message: "Impressão registrada sem fechar a conta", mesa_id: mesaId };
    });
}

export async function updateMesaStatus(mesaId, status) {
    return withTransaction("atualização de mesa", async (client) => {
        await getTableAndLock(client, mesaId);
        const active = await client.query(`
            SELECT EXISTS (
                SELECT 1 FROM pedidos p
                JOIN pedido_itens pi ON pi.pedido_id = p.id
                WHERE p.mesa_id = $1 AND p.status = 'aberto'
                  AND pi.status_preparo <> 'cancelado'
            ) AS has_active
        `, [mesaId]);
        if (status === "livre" && active.rows[0].has_active) {
            throw httpError("Não é possível liberar uma mesa com itens ativos", 409);
        }
        if (status === "ocupada" && !active.rows[0].has_active) {
            throw httpError("A mesa só pode ser ocupada ao registrar um pedido", 409);
        }
        if (status === "livre") {
            await client.query("DELETE FROM mesa_impressoes WHERE mesa_id = $1", [mesaId]);
        }
        const result = await client.query("UPDATE mesas SET status = $1 WHERE id = $2 RETURNING *", [status, mesaId]);
        return result.rows[0];
    });
}

/** Atualiza área, formato e/ou posição no mapa. Campos ausentes ficam como estão. */
export async function updateMesaLayout(mesaId, { area, formato, mapaX, mapaY, posicaoInformada }) {
    const result = await database.query(`
        UPDATE mesas SET
            area = COALESCE($2, area),
            formato = COALESCE($3, formato),
            mapa_x = CASE WHEN $6 THEN $4::numeric ELSE mapa_x END,
            mapa_y = CASE WHEN $6 THEN $5::numeric ELSE mapa_y END
        WHERE id = $1
        RETURNING id, numero, area, formato, mapa_x, mapa_y
    `, [mesaId, area ?? null, formato ?? null, mapaX, mapaY, posicaoInformada]);
    const row = result.rows[0];
    if (!row) throw httpError("Mesa não encontrada", 404);
    return {
        ...row,
        mapa_x: row.mapa_x === null ? null : Number(row.mapa_x),
        mapa_y: row.mapa_y === null ? null : Number(row.mapa_y)
    };
}

/** Mesas desativadas, para o gerenciador poder reativá-las. */
export async function listInactiveMesas() {
    const result = await database.query(
        "SELECT id, numero, area, formato, fechada_com_area FROM mesas WHERE NOT ativa ORDER BY numero"
    );
    return result.rows;
}

/**
 * Desativa ou reativa uma mesa. Só desativa mesa sem conta aberta; ao desativar,
 * apaga a marca de conta impressa. A posição no mapa é mantida: ao voltar, a mesa
 * reaparece onde estava.
 */
export async function setMesaActive(mesaId, ativa) {
    return withTransaction("ativação de mesa", async (client) => {
        await getTableAndLock(client, mesaId);
        if (!ativa) {
            if (await hasOpenItems(client, mesaId)) {
                throw httpError("Não é possível desativar uma mesa com conta aberta. Feche a conta antes.", 409);
            }
            await client.query("DELETE FROM mesa_impressoes WHERE mesa_id = $1", [mesaId]);
        }
        const result = await client.query(`
            UPDATE mesas SET
                ativa = $2,
                fechada_com_area = FALSE,
                status = CASE WHEN $2 THEN status ELSE 'livre' END
            WHERE id = $1
            RETURNING id, numero, area, formato, ativa
        `, [mesaId, ativa]);
        return result.rows[0];
    });
}

/**
 * Fecha ou reabre uma área inteira. Fechar desativa todas as mesas ativas da área
 * (recusa se alguma tiver conta aberta); reabrir reativa só as que foram fechadas
 * junto com a área, não as desativadas uma a uma.
 */
export async function setAreaOpen(area, aberta) {
    return withTransaction("abertura de área", async (client) => {
        if (aberta) {
            const result = await client.query(`
                UPDATE mesas SET ativa = TRUE, fechada_com_area = FALSE
                WHERE area = $1 AND NOT ativa AND fechada_com_area
                RETURNING numero
            `, [area]);
            const numeros = result.rows.map((row) => Number(row.numero)).sort((x, y) => x - y);
            return { area, aberta: true, mesas: numeros };
        }
        const mesasDaArea = await client.query(
            "SELECT id, numero FROM mesas WHERE area = $1 AND ativa ORDER BY numero FOR UPDATE",
            [area]
        );
        const comConta = [];
        for (const mesa of mesasDaArea.rows) {
            if (await hasOpenItems(client, mesa.id)) comConta.push(Number(mesa.numero));
        }
        if (comConta.length > 0) {
            const lista = comConta.join(", ");
            throw httpError(
                comConta.length === 1
                    ? `Não é possível fechar a área: a mesa ${lista} está com conta aberta.`
                    : `Não é possível fechar a área: as mesas ${lista} estão com conta aberta.`,
                409
            );
        }
        const ids = mesasDaArea.rows.map((mesa) => mesa.id);
        await client.query("DELETE FROM mesa_impressoes WHERE mesa_id = ANY($1::bigint[])", [ids]);
        await client.query(`
            UPDATE mesas SET ativa = FALSE, fechada_com_area = TRUE, status = 'livre'
            WHERE id = ANY($1::bigint[])
        `, [ids]);
        return { area, aberta: false, mesas: mesasDaArea.rows.map((mesa) => Number(mesa.numero)) };
    });
}

export async function deleteMesa(mesaId) {
    const result = await database.query(`
        DELETE FROM mesas m
        WHERE m.id = $1
          AND NOT EXISTS (SELECT 1 FROM pedidos p WHERE p.mesa_id = m.id)
        RETURNING m.id
    `, [mesaId]);
    if (!result.rows[0]) throw httpError("Mesa inexistente ou referenciada por pedidos", 409);
}
