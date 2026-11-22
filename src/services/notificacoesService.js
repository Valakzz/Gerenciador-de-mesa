import { database } from "../config/database.js";
import { httpError } from "../lib/errors.js";
import { ADMIN_NICKNAME } from "./pedidosService.js";

const MAX_BIGINT = 9223372036854775807n;

/**
 * Eventos persistidos de pedido recebido (cozinha/admin) e pedido pronto (garçom
 * responsável). Sem cursor, devolve apenas o cursor atual para a tela começar a acompanhar.
 */
export async function listNotifications({ cursor, role, nickname }) {
    if (cursor !== undefined && (typeof cursor !== "string"
        || !/^\d{1,19}$/.test(cursor) || BigInt(cursor) > MAX_BIGINT)) {
        throw httpError("Cursor de notificações inválido", 400);
    }
    if (cursor === undefined) {
        const result = await database.query("SELECT COALESCE(MAX(id), 0)::text AS cursor FROM pedidos_notificacoes");
        return { cursor: result.rows[0].cursor, events: [] };
    }

    const result = await database.query(`
        WITH batch AS (
            SELECT id, tipo, pedido_id, mesa_numero, garcom_nickname
            FROM pedidos_notificacoes
            WHERE id > $1
            ORDER BY id
            LIMIT 100
        )
        SELECT COALESCE((SELECT MAX(id)::text FROM batch), $1::text) AS cursor,
               COALESCE((
                   SELECT json_agg(json_build_object(
                       'id', visible.id::text,
                       'tipo', visible.tipo,
                       'pedido_id', visible.pedido_id::text,
                       'mesa_numero', visible.mesa_numero
                   ) ORDER BY visible.id)
                   FROM batch AS visible
                   WHERE (
                       ($2 IN ('cozinha', 'admin') AND visible.tipo = 'pedido_recebido')
                       -- Garçom: "pronto" dos próprios pedidos e dos pedidos do gerenciador
                       -- (que qualquer garçom pode entregar), e todo pedido lançado pelo gerenciador.
                       OR ($2 = 'garcom' AND visible.tipo = 'pedido_pronto'
                           AND visible.garcom_nickname IN ($3, $4))
                       OR ($2 = 'garcom' AND visible.tipo = 'pedido_gerenciador')
                   )
               ), '[]'::json) AS events
    `, [cursor, role, nickname, ADMIN_NICKNAME]);
    return result.rows[0];
}
