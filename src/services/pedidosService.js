import { createHash } from "node:crypto";
import { applyOrderStockChanges } from "./estoqueService.js";
import { database } from "../config/database.js";
import { httpError } from "../lib/errors.js";
import { withTransaction } from "../lib/transaction.js";
import {
    normalizeObservation,
    normalizeWaiterNickname,
    parseCurrencyCents,
    parsePositiveInteger,
    requireIdempotencyKey
} from "../lib/validators.js";
import {
    finalizeOrderIfNoOpenItems,
    getTableAndLock,
    OPEN_QTY,
    PAID_QTY,
    reserveIdempotencyKey,
    setMesaStatusFromOpenOrders,
    storeIdempotentResponse
} from "./orderState.js";

export const ADMIN_NICKNAME = "Administração";

const VALID_ITEM_STATUSES = new Set(["pendente", "em_preparo", "pronto", "entregue", "cancelado"]);
const ITEM_TRANSITIONS = {
    pendente: ["em_preparo", "cancelado"],
    em_preparo: ["pronto", "cancelado"],
    pronto: ["entregue", "cancelado"],
    entregue: [],
    cancelado: []
};

export function validateItemStatus(status) {
    const normalized = String(status || "").trim().toLowerCase();
    if (!VALID_ITEM_STATUSES.has(normalized)) throw httpError(`Status inválido: ${status}`, 400);
    return normalized;
}

function ensureItemTransition(currentStatus, nextStatus) {
    const current = validateItemStatus(currentStatus);
    const next = validateItemStatus(nextStatus);
    if (current === next) return next;
    if (!ITEM_TRANSITIONS[current].includes(next)) {
        throw httpError(`Transição de status inválida: ${current} -> ${next}`, 409);
    }
    return next;
}

/**
 * Linhas de pedido no formato usado pelas telas. `kitchenOnly` devolve somente o
 * que ainda precisa passar pela cozinha (itens de entrega direta já nascem "entregue").
 */
async function getItemViewRows({ mesaId, kitchenOnly = false } = {}) {
    const values = [];
    const filters = [
        "p.status = 'aberto'",
        "pi.status_preparo <> 'cancelado'",
        `${OPEN_QTY} > 0`
    ];
    if (mesaId !== undefined) {
        values.push(mesaId);
        filters.push(`p.mesa_id = $${values.length}`);
    }
    if (kitchenOnly) filters.push("pi.status_preparo <> 'entregue'");
    const result = await database.query(`
        SELECT pi.id, pi.id AS pedido_id, p.id AS pedido_cabecalho_id,
               p.mesa_id, m.numero AS mesa_numero, pi.comida_id,
               pi.produto_nome_snapshot AS comida_nome,
               ${OPEN_QTY} AS quantidade,
               pi.preco_unitario_snapshot AS preco_unitario, pi.observacao,
               pi.status_preparo AS status, pi.criado_em, p.status AS pedido_status
        FROM pedido_itens pi
        JOIN pedidos p ON p.id = pi.pedido_id
        JOIN mesas m ON m.id = p.mesa_id
        WHERE ${filters.join(" AND ")}
        ORDER BY p.criado_em, p.id, pi.id
    `, values);
    return result.rows;
}

export function listKitchenItems() {
    return getItemViewRows({ kitchenOnly: true });
}

/** Quantos pedidos foram lançados hoje (ignora os que tiveram todos os itens cancelados). */
export async function countTodayOrders() {
    const result = await database.query(`
        SELECT COUNT(*)::int AS total
        FROM pedidos p
        WHERE p.criado_em >= CURRENT_DATE
          AND EXISTS (
              SELECT 1 FROM pedido_itens pi
              WHERE pi.pedido_id = p.id AND pi.status_preparo <> 'cancelado'
          )
    `);
    return { total_pedidos: result.rows[0].total };
}

export function listMesaItems(mesaId) {
    return getItemViewRows({ mesaId });
}

export async function listWaiterItems(nickname) {
    const result = await database.query(`
        SELECT pi.id, pi.id AS pedido_id, p.id AS pedido_cabecalho_id,
               p.mesa_id, m.numero AS mesa_numero, pi.comida_id,
               pi.produto_nome_snapshot AS comida_nome,
               ${OPEN_QTY} AS quantidade,
               pi.preco_unitario_snapshot AS preco_unitario, pi.observacao,
               pi.status_preparo AS status, p.criado_em, p.garcom_nickname,
               p.status AS pedido_status
        FROM pedidos p
        JOIN pedido_itens pi ON pi.pedido_id = p.id
        JOIN mesas m ON m.id = p.mesa_id
        WHERE (
            p.garcom_nickname = $1
            OR (p.garcom_nickname = $2 AND p.status = 'aberto')
        )
          AND pi.status_preparo <> 'cancelado'
          AND ${OPEN_QTY} > 0
        ORDER BY p.criado_em DESC, p.id DESC, pi.id
    `, [nickname, ADMIN_NICKNAME]);
    return result.rows;
}

function normalizeOrderItems(rawItems) {
    if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 50) {
        throw httpError("Informe de 1 a 50 itens no pedido", 400);
    }
    const grouped = new Map();
    for (const raw of rawItems) {
        const item = {
            comidaId: parsePositiveInteger(raw?.comida_id, "comida_id"),
            quantidade: parsePositiveInteger(raw?.quantidade, "quantidade"),
            observacao: normalizeObservation(raw?.observacao)
        };
        const key = JSON.stringify([item.comidaId, item.observacao]);
        const combinedQuantity = (grouped.get(key)?.quantidade || 0) + item.quantidade;
        if (!Number.isSafeInteger(combinedQuantity)) throw httpError("A quantidade total do produto excede o limite permitido", 400);
        grouped.set(key, { ...item, quantidade: combinedQuantity });
    }
    return [...grouped.values()];
}

/**
 * Cria um pedido de forma idempotente. Retorna `{ replayed, body }`; quando a
 * mesma Idempotency-Key é reenviada com o mesmo conteúdo, devolve a resposta original.
 */
export async function createOrder({ role, nicknameHeader, body, idempotencyKey: rawKey }) {
    if (!["garcom", "admin"].includes(role)) throw httpError("Seu perfil não pode registrar pedidos", 403);
    const mesaId = parsePositiveInteger(body?.mesa_id, "mesa_id");
    const items = normalizeOrderItems(body?.itens);
    const nickname = role === "garcom"
        ? normalizeWaiterNickname(nicknameHeader || body?.garcom_nickname)
        : ADMIN_NICKNAME;
    if (role === "garcom" && body?.garcom_nickname
        && normalizeWaiterNickname(body.garcom_nickname) !== nickname) {
        throw httpError("O apelido do pedido não corresponde à sessão do garçom", 403);
    }
    const idempotencyKey = requireIdempotencyKey(rawKey);

    const canonicalItems = [...items].sort((a, b) => a.comidaId - b.comidaId
        || a.observacao.localeCompare(b.observacao) || a.quantidade - b.quantidade);
    const fingerprint = createHash("sha256").update(JSON.stringify({
        mesa_id: mesaId,
        garcom_nickname: nickname,
        itens: canonicalItems
    })).digest("hex");

    return withTransaction("criação de pedido", async (client) => {
        const previous = await reserveIdempotencyKey(client, "pedidos_requisicoes", idempotencyKey, fingerprint,
            "Idempotency-Key já usada com outro conteúdo", "Requisição ainda em processamento");
        if (previous) return { replayed: true, body: { ...previous, replayed: true } };

        const mesa = await getTableAndLock(client, mesaId);
        if (!mesa.ativa) throw httpError("Esta mesa está desativada", 409);
        if (mesa.status === "livre") {
            await client.query("DELETE FROM mesa_impressoes WHERE mesa_id = $1", [mesaId]);
        }
        const pedido = (await client.query(
            "INSERT INTO pedidos (mesa_id, garcom_nickname, status) VALUES ($1, $2, 'aberto') RETURNING id, mesa_id, status, criado_em",
            [mesaId, nickname]
        )).rows[0];

        // Desconta o estoque (produtos com controle) antes de gravar os itens; sem saldo, recusa tudo.
        const stockChanges = new Map();
        for (const item of items) {
            stockChanges.set(item.comidaId, (stockChanges.get(item.comidaId) || 0) - item.quantidade);
        }
        await applyOrderStockChanges(client, stockChanges, `pedido #${pedido.id} (${nickname})`);

        const createdItems = [];
        for (const item of items) {
            const food = (await client.query(`
                SELECT c.id, c.nome, c.preco,
                       COALESCE(c.entrega_direta, cat.entrega_direta, FALSE) AS entrega_direta
                FROM comidas c
                LEFT JOIN categorias cat ON cat.id = c.categoria_id
                WHERE c.id = $1 AND c.ativa = TRUE
                FOR SHARE OF c
            `, [item.comidaId])).rows[0];
            if (!food) throw httpError(`Produto ${item.comidaId} não encontrado ou inativo`, 404);
            const priceCents = parseCurrencyCents(String(food.preco), "Preço do cardápio", { allowZero: false });
            const row = (await client.query(`
                INSERT INTO pedido_itens
                    (pedido_id, comida_id, produto_nome_snapshot, quantidade,
                     preco_unitario_snapshot, observacao, status_preparo)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                RETURNING *
            `, [
                pedido.id,
                food.id,
                food.nome,
                item.quantidade,
                (priceCents / 100).toFixed(2),
                item.observacao,
                food.entrega_direta ? "entregue" : "pendente"
            ])).rows[0];
            createdItems.push({
                id: row.id,
                pedido_id: row.id,
                pedido_cabecalho_id: pedido.id,
                mesa_id: mesaId,
                mesa_numero: mesa.numero,
                comida_id: row.comida_id,
                comida_nome: row.produto_nome_snapshot,
                quantidade: row.quantidade,
                preco_unitario: row.preco_unitario_snapshot,
                observacao: row.observacao,
                status: row.status_preparo,
                criado_em: row.criado_em
            });
        }
        if (createdItems.some((item) => item.status === "pendente")) {
            await client.query(`
                INSERT INTO pedidos_notificacoes (tipo, pedido_id, mesa_numero, garcom_nickname)
                VALUES ('pedido_recebido', $1, $2, $3)
                ON CONFLICT (tipo, pedido_id) DO NOTHING
            `, [pedido.id, mesa.numero, nickname]);
        }
        // Pedido lançado pelo gerenciador: avisa (e apita para) todos os garçons.
        if (role === "admin") {
            await client.query(`
                INSERT INTO pedidos_notificacoes (tipo, pedido_id, mesa_numero, garcom_nickname)
                VALUES ('pedido_gerenciador', $1, $2, $3)
                ON CONFLICT (tipo, pedido_id) DO NOTHING
            `, [pedido.id, mesa.numero, nickname]);
        }
        await client.query("UPDATE mesas SET status = 'ocupada' WHERE id = $1", [mesaId]);
        const resultBody = {
            message: "Pedido registrado",
            pedido: { id: pedido.id, mesa_id: mesaId },
            pedidos: createdItems,
            replayed: false
        };
        await storeIdempotentResponse(client, "pedidos_requisicoes", idempotencyKey, resultBody);
        return { replayed: false, body: resultBody };
    });
}

async function lockItemAndMesa(client, itemId) {
    const lookup = await client.query(`
        SELECT p.mesa_id
        FROM pedido_itens pi JOIN pedidos p ON p.id = pi.pedido_id
        WHERE pi.id = $1
    `, [itemId]);
    if (!lookup.rows[0]) throw httpError("Item do pedido não encontrado", 404);
    const mesaId = Number(lookup.rows[0].mesa_id);
    await getTableAndLock(client, mesaId);
    const itemResult = await client.query(`
        SELECT pi.*, p.status AS pedido_status, p.garcom_nickname
        FROM pedido_itens pi JOIN pedidos p ON p.id = pi.pedido_id
        WHERE pi.id = $1
        FOR UPDATE OF p, pi
    `, [itemId]);
    if (!itemResult.rows[0]) throw httpError("Item do pedido não encontrado", 404);
    return { mesaId, item: itemResult.rows[0] };
}

async function paidQuantity(client, itemId) {
    const result = await client.query(
        "SELECT COALESCE(SUM(quantidade), 0)::int AS quantidade_paga FROM historico_itens WHERE pedido_item_id = $1",
        [itemId]
    );
    return Number(result.rows[0].quantidade_paga);
}

/** Altera quantidade e/ou status de preparo de uma linha, respeitando o perfil de quem pede. */
export async function updateOrderItem({ itemId, role, nicknameHeader, body }) {
    const quantity = body?.quantidade === undefined ? null : parsePositiveInteger(body.quantidade, "quantidade");
    const nextStatus = body?.status === undefined ? null : validateItemStatus(body.status);
    if (quantity !== null && !["garcom", "admin"].includes(role)) {
        throw httpError("Seu perfil não pode alterar a quantidade", 403);
    }
    if (nextStatus !== null && !["cozinha", "garcom", "admin"].includes(role)) {
        throw httpError("Seu perfil não pode atualizar o status do pedido", 403);
    }
    if (role === "cozinha" && nextStatus !== null && !["em_preparo", "pronto"].includes(nextStatus)) {
        throw httpError("A cozinha só pode marcar pedidos como em preparo ou prontos", 403);
    }
    if (role === "garcom" && (quantity !== null || nextStatus !== "entregue")) {
        throw httpError("O garçom só pode confirmar a entrega de pedidos prontos", 403);
    }
    if (quantity === null && nextStatus === null) throw httpError("Nenhuma alteração informada", 400);

    return withTransaction("atualização de item", async (client) => {
        const { mesaId, item } = await lockItemAndMesa(client, itemId);
        if (item.pedido_status !== "aberto") throw httpError("O pedido não está aberto", 409);
        if (role === "garcom") {
            if (item.garcom_nickname !== ADMIN_NICKNAME) {
                const nickname = normalizeWaiterNickname(nicknameHeader);
                if (nickname !== item.garcom_nickname) throw httpError("Este pedido pertence a outro garçom", 403);
            }
            if (item.status_preparo !== "pronto" || nextStatus !== "entregue") {
                throw httpError("Só é possível entregar um pedido que esteja pronto", 409);
            }
        }
        if (quantity !== null && (item.status_preparo !== "pendente" || item.cancelado_em)) {
            throw httpError("Só é possível alterar a quantidade de um item pendente", 409);
        }
        if (quantity !== null && quantity < Number(item.quantidade_cancelada) + await paidQuantity(client, itemId)) {
            throw httpError("A quantidade não pode ficar abaixo das unidades pagas ou canceladas", 409);
        }

        const values = [];
        const updates = [];
        if (quantity !== null) {
            values.push(quantity);
            updates.push(`quantidade = $${values.length}`);
        }
        if (nextStatus !== null) {
            ensureItemTransition(item.status_preparo, nextStatus);
            values.push(nextStatus);
            updates.push(`status_preparo = $${values.length}`);
            if (nextStatus === "cancelado") updates.push("cancelado_em = CURRENT_TIMESTAMP");
        }
        if (item.comida_id && (quantity !== null || nextStatus === "cancelado")) {
            let delta = 0;
            if (quantity !== null) delta -= quantity - Number(item.quantidade);
            if (nextStatus === "cancelado") {
                const finalQuantity = quantity ?? Number(item.quantidade);
                delta += finalQuantity - Number(item.quantidade_cancelada) - await paidQuantity(client, itemId);
            }
            await applyOrderStockChanges(client, new Map([[Number(item.comida_id), delta]]),
                `${nextStatus === "cancelado" ? "cancelamento" : "ajuste"} do pedido #${item.pedido_id}`);
        }
        values.push(itemId);
        const updated = await client.query(
            `UPDATE pedido_itens SET ${updates.join(", ")} WHERE id = $${values.length} RETURNING *`,
            values
        );
        if (nextStatus === "pronto" && item.status_preparo !== "pronto") {
            await client.query(`
                INSERT INTO pedidos_notificacoes
                    (tipo, pedido_id, pedido_item_id, mesa_numero, garcom_nickname)
                SELECT 'pedido_pronto', p.id, $1, m.numero, p.garcom_nickname
                FROM pedidos p
                JOIN mesas m ON m.id = p.mesa_id
                WHERE p.id = $2
                ON CONFLICT (tipo, pedido_id) DO NOTHING
            `, [itemId, item.pedido_id]);
        }
        if (nextStatus === "cancelado") await finalizeOrderIfNoOpenItems(client, item.pedido_id);
        await setMesaStatusFromOpenOrders(client, mesaId);
        return updated.rows[0];
    });
}

/** Cancela unidades ainda não pagas de uma linha (todas, se `quantidade` não for informada). */
export async function cancelOrderItem({ itemId, role, quantidade }) {
    if (!["garcom", "admin"].includes(role)) throw httpError("Seu perfil não pode cancelar itens", 403);
    const requestedQuantity = quantidade === undefined ? null : parsePositiveInteger(quantidade, "quantidade");

    return withTransaction("cancelamento de item", async (client) => {
        const { mesaId, item } = await lockItemAndMesa(client, itemId);
        if (item.pedido_status !== "aberto") throw httpError("O pedido não está aberto", 409);
        if (item.status_preparo === "cancelado") throw httpError("O item já foi cancelado", 409);
        if (item.status_preparo === "entregue" && role !== "admin") {
            throw httpError("Não é possível cancelar um item já entregue", 409);
        }
        const remainingQuantity = Number(item.quantidade) - Number(item.quantidade_cancelada)
            - await paidQuantity(client, itemId);
        if (remainingQuantity <= 0) throw httpError("Não há unidades pendentes para cancelar", 409);
        const cancelQuantity = requestedQuantity ?? remainingQuantity;
        if (cancelQuantity > remainingQuantity) {
            throw httpError("A quantidade excede as unidades ainda não pagas", 409);
        }
        const cancelsAllRemaining = cancelQuantity === remainingQuantity;
        const updated = await client.query(`
            UPDATE pedido_itens
            SET quantidade_cancelada = quantidade_cancelada + $2,
                status_preparo = CASE WHEN $3 THEN 'cancelado' ELSE status_preparo END,
                cancelado_em = CASE WHEN $3 THEN CURRENT_TIMESTAMP ELSE cancelado_em END
            WHERE id = $1 RETURNING *
        `, [itemId, cancelQuantity, cancelsAllRemaining]);
        if (item.comida_id) {
            await applyOrderStockChanges(client, new Map([[Number(item.comida_id), cancelQuantity]]),
                `cancelamento do pedido #${item.pedido_id}`);
        }
        if (cancelsAllRemaining) await finalizeOrderIfNoOpenItems(client, item.pedido_id);
        const mesaStatus = await setMesaStatusFromOpenOrders(client, mesaId);
        return {
            message: cancelQuantity === 1 ? "Uma unidade cancelada" : `${cancelQuantity} unidades canceladas`,
            item: updated.rows[0],
            quantidade_cancelada_agora: cancelQuantity,
            mesa_status: mesaStatus
        };
    });
}

/**
 * Transfere itens em aberto de uma mesa para outra (ex.: o cliente mudou de mesa).
 * Leva só as unidades ainda não pagas nem canceladas; o que já foi pago ou
 * cancelado fica registrado na mesa de origem. O garçom e o horário do pedido
 * são mantidos, e o estoque não muda (é o mesmo consumo).
 */
export async function transferItems({ mesaId, body }) {
    const destinationId = parsePositiveInteger(body?.mesa_destino_id, "mesa_destino_id");
    if (destinationId === mesaId) throw httpError("Escolha uma mesa de destino diferente da atual", 400);
    const rawIds = body?.item_ids;
    if (!Array.isArray(rawIds) || !rawIds.length || rawIds.length > 500) {
        throw httpError("Selecione ao menos um item para transferir", 400);
    }
    const itemIds = rawIds.map((id) => parsePositiveInteger(id, "item_ids"));
    if (new Set(itemIds).size !== itemIds.length) throw httpError("A lista de itens contém duplicatas", 400);
    // Quantas unidades de cada linha levar (ausente = todas as unidades em aberto).
    const rawQuantities = body?.item_quantities;
    if (rawQuantities !== undefined && (!rawQuantities || typeof rawQuantities !== "object" || Array.isArray(rawQuantities))) {
        throw httpError("Informe quantidades válidas para os itens", 400);
    }
    const requestedQuantities = new Map(Object.entries(rawQuantities || {}).map(([id, quantity]) =>
        [parsePositiveInteger(id, "item_quantities"), parsePositiveInteger(quantity, "item_quantities")]));
    if ([...requestedQuantities.keys()].some((id) => !itemIds.includes(id))) {
        throw httpError("Há quantidades para itens que não foram selecionados", 400);
    }

    return withTransaction("transferência de itens", async (client) => {
        // Trava as duas mesas sempre na mesma ordem, para evitar deadlock.
        const tables = new Map();
        for (const id of [mesaId, destinationId].sort((a, b) => a - b)) {
            tables.set(id, await getTableAndLock(client, id));
        }
        const origin = tables.get(mesaId);
        const destination = tables.get(destinationId);
        if (!destination.ativa) throw httpError("A mesa de destino está desativada", 409);

        const selected = await client.query(`
            SELECT pi.id, pi.pedido_id, ${OPEN_QTY}::int AS quantidade_aberta
            FROM pedido_itens pi JOIN pedidos p ON p.id = pi.pedido_id
            WHERE p.mesa_id = $1 AND p.status = 'aberto'
              AND pi.id = ANY($2::bigint[])
              AND pi.status_preparo <> 'cancelado'
              AND ${OPEN_QTY} > 0
            ORDER BY pi.id
            FOR UPDATE OF p, pi
        `, [mesaId, itemIds]);
        if (selected.rows.length !== itemIds.length) {
            throw httpError("Um ou mais itens não estão mais em aberto nesta mesa. Atualize e tente novamente.", 409);
        }
        const selectedByOrder = new Map();
        for (const row of selected.rows) {
            const orderId = Number(row.pedido_id);
            if (!selectedByOrder.has(orderId)) selectedByOrder.set(orderId, new Map());
            const open = Number(row.quantidade_aberta);
            const quantity = requestedQuantities.get(Number(row.id)) ?? open;
            if (quantity > open) {
                throw httpError(`Só há ${open} ${open === 1 ? "unidade" : "unidades"} em aberto de um dos itens. Atualize e tente novamente.`, 409);
            }
            selectedByOrder.get(orderId).set(Number(row.id), quantity);
        }

        let movedUnits = 0;
        for (const [orderId, selectedItems] of selectedByOrder) {
            const lines = (await client.query(`
                SELECT pi.id, pi.quantidade_cancelada, ${PAID_QTY}::int AS quantidade_paga, ${OPEN_QTY}::int AS quantidade_aberta
                FROM pedido_itens pi WHERE pi.pedido_id = $1
            `, [orderId])).rows;
            // Linha que vai inteira: nada pago, nada cancelado e todas as unidades selecionadas.
            const untouched = (line) => Number(line.quantidade_paga) === 0 && Number(line.quantidade_cancelada) === 0
                && selectedItems.get(Number(line.id)) === Number(line.quantidade_aberta);
            // Pedido inteiro (nada pago, nada cancelado em parte): basta mudar a mesa do pedido.
            const wholeOrder = lines.every((line) => selectedItems.has(Number(line.id))
                ? untouched(line)
                : Number(line.quantidade_aberta) === 0 && Number(line.quantidade_paga) === 0);
            if (wholeOrder) {
                await client.query("UPDATE pedidos SET mesa_id = $1 WHERE id = $2", [destinationId, orderId]);
                for (const quantity of selectedItems.values()) movedUnits += quantity;
                continue;
            }
            const newOrder = (await client.query(`
                INSERT INTO pedidos (mesa_id, garcom_nickname, status, criado_em)
                SELECT $1, garcom_nickname, 'aberto', criado_em FROM pedidos WHERE id = $2
                RETURNING id
            `, [destinationId, orderId])).rows[0].id;
            for (const line of lines) {
                const quantity = selectedItems.get(Number(line.id));
                if (!quantity) continue;
                movedUnits += quantity;
                if (untouched(line)) {
                    await client.query("UPDATE pedido_itens SET pedido_id = $1 WHERE id = $2", [newOrder, line.id]);
                    continue;
                }
                // O que fica (pago, cancelado ou não selecionado) continua na origem;
                // as unidades levadas viram uma linha nova no destino.
                await client.query(`
                    INSERT INTO pedido_itens
                        (pedido_id, comida_id, produto_nome_snapshot, quantidade, preco_unitario_snapshot,
                         observacao, status_preparo, criado_em)
                    SELECT $1, comida_id, produto_nome_snapshot, $2, preco_unitario_snapshot,
                           observacao, status_preparo, criado_em
                    FROM pedido_itens WHERE id = $3
                `, [newOrder, quantity, line.id]);
                await client.query("UPDATE pedido_itens SET quantidade = quantidade - $1 WHERE id = $2", [quantity, line.id]);
            }
            await finalizeOrderIfNoOpenItems(client, orderId);
        }

        await setMesaStatusFromOpenOrders(client, mesaId);
        await setMesaStatusFromOpenOrders(client, destinationId);
        return {
            message: `${movedUnits} ${movedUnits === 1 ? "unidade transferida" : "unidades transferidas"} `
                + `da mesa ${origin.numero} para a mesa ${destination.numero}`,
            mesa_origem: { id: mesaId, numero: origin.numero },
            mesa_destino: { id: destinationId, numero: destination.numero },
            unidades: movedUnits
        };
    });
}
