import { createHash }           from "node:crypto";
import { database }             from "../config/database.js";
import { FoodRepository }       from "../models/foodRepository.js";

const foodRepository = new FoodRepository(database);
const PAYMENT_METHODS = new Set(["dinheiro", "cartao_debito", "cartao_credito", "pix"]);
const VALID_ITEM_STATUSES = new Set(["pendente", "em_preparo", "pronto", "entregue", "cancelado"]);
const BEVERAGE_CATEGORY_PATTERN = "(bebid|refriger|drink|suco|sumo|[áa]gua|cerveja|chopp|chope|vinho|destil|coquetel|caf[eé]|ch[aá]|milkshake|vitamin|n[aã]o alco[oó]l|limonad|energ[eé]tico|coca[- ]?cola)";
const BEVERAGE_CATEGORY_REGEX = /bebid|refriger|drink|suco|sumo|agua|cerveja|chopp|chope|vinho|destil|coquetel|cafe|cha|milkshake|vitamin|nao alcool|limonad|energetico|coca[- ]?cola/;
const ITEM_TRANSITIONS = {
    pendente: ["em_preparo", "cancelado"],
    em_preparo: ["pronto", "cancelado"],
    pronto: ["entregue", "cancelado"],
    entregue: [],
    cancelado: []
};

function httpError(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function parsePositiveInteger(value, fieldName) {
    if (value === undefined || value === null || value === "") {
        throw httpError(`${fieldName} é obrigatório`, 400);
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw httpError(`${fieldName} deve ser um inteiro positivo`, 400);
    }
    return parsed;
}

function parseCurrencyCents(value, fieldName, { allowZero = true } = {}) {
    const amount = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 ||
        Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001 ||
        (!allowZero && amount === 0)) {
        throw httpError(`${fieldName} deve ser um valor monetário válido com até duas casas decimais`, 400);
    }
    return Math.round(amount * 100);
}

function normalizeObservation(value) {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string") throw httpError("A observação deve ser texto", 400);
    const observation = value.trim();
    if (observation.length > 500) throw httpError("A observação não pode exceder 500 caracteres", 400);
    return observation;
}

function normalizeWaiterNickname(value) {
    if (typeof value !== "string") throw httpError("Informe o apelido do garçom", 400);
    const nickname = value.trim();
    if (!nickname) throw httpError("Informe o apelido do garçom", 400);
    if (nickname.length > 80) throw httpError("O apelido do garçom não pode exceder 80 caracteres", 400);
    return nickname;
}

function isBeverageCategory(categoryName, productName = "") {
    const normalizedCategory = String(categoryName || "")
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase();
    if (BEVERAGE_CATEGORY_REGEX.test(normalizedCategory)) return true;
    if (normalizedCategory.includes("combo")) return false;
    const normalizedProduct = String(productName || "")
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase();
    return BEVERAGE_CATEGORY_REGEX.test(normalizedProduct);
}

async function markOpenBeveragesAsDelivered(queryable, mesaId) {
    const mesaFilter = mesaId === undefined ? "" : "AND p.mesa_id = $2";
    const values = mesaId === undefined ? [] : [mesaId];
    await queryable.query(`
        UPDATE pedido_itens pi
        SET status_preparo = 'entregue'
        FROM pedidos p, comidas c, categorias cat
        WHERE pi.pedido_id = p.id
          AND pi.comida_id = c.id
          AND c.categoria_id = cat.id
          AND p.status = 'aberto'
          AND pi.status_preparo NOT IN ('entregue', 'cancelado')
          AND (
              cat.nome ~* $1
              OR (COALESCE(cat.nome, '') !~* 'combo' AND pi.produto_nome_snapshot ~* $1)
          )
          ${mesaFilter}
    `, [BEVERAGE_CATEGORY_PATTERN, ...values]);
}

function validateItemStatus(status) {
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

function respondError(response, error, genericMessage) {
    const status = error.status || 500;
    if (status === 500) console.error(genericMessage, error);
    return response.status(status).json({ error: status === 500 ? genericMessage : error.message });
}

function rollback(client, transactionStarted, context) {
    if (!transactionStarted) return Promise.resolve();
    return client.query("ROLLBACK").catch((error) => {
        console.error(`Falha ao desfazer transação (${context}):`, error.message);
    });
}

async function setMesaStatusFromOpenOrders(client, mesaId) {
    const active = await client.query(`
        SELECT EXISTS (
        SELECT 1
        FROM pedidos p
        JOIN pedido_itens pi ON pi.pedido_id = p.id
        WHERE p.mesa_id = $1
        AND p.status = 'aberto'
        AND pi.status_preparo <> 'cancelado'
        AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
            SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
        ), 0) > 0
        ) AS ocupada
    `, [mesaId]);
    const status = active.rows[0].ocupada ? "ocupada" : "livre";
    await client.query("UPDATE mesas SET status = $1 WHERE id = $2", [status, mesaId]);
    if (status === "livre") {
        await client.query("DELETE FROM mesa_impressoes WHERE mesa_id = $1", [mesaId]);
    }
    return status;
}

async function finalizeOrderIfNoOpenItems(client, orderId) {
    const openItems = await client.query(`
        SELECT EXISTS (
            SELECT 1 FROM pedido_itens pi
            WHERE pi.pedido_id = $1 AND pi.status_preparo <> 'cancelado'
              AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
                  SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
              ), 0) > 0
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

async function getTableAndLock(client, mesaId) {
    const result = await client.query("SELECT * FROM mesas WHERE id = $1 FOR UPDATE", [mesaId]);
    if (!result.rows[0]) throw httpError("Mesa não encontrada", 404);
    return result.rows[0];
}

async function getItemViewRows(queryable, { mesaId, activeOnly = false, kitchenOnly = false } = {}) {
    if (kitchenOnly || activeOnly) await markOpenBeveragesAsDelivered(queryable, mesaId);
    const filters = [];
    const values = [];
    if (mesaId !== undefined) {
        values.push(mesaId);
        filters.push(`p.mesa_id = $${values.length}`);
    }
    if (activeOnly || kitchenOnly) {
        filters.push(`p.status = 'aberto' AND pi.status_preparo <> 'cancelado'
            AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
                SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
            ), 0) > 0`);
    }
    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
    const result = await queryable.query(`
        SELECT pi.id, pi.id AS pedido_id, p.id AS pedido_cabecalho_id,
        p.mesa_id, m.numero AS mesa_numero, pi.comida_id,
        pi.produto_nome_snapshot AS comida_nome,
        pi.quantidade - pi.quantidade_cancelada - COALESCE((
            SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
        ), 0) AS quantidade,
        pi.preco_unitario_snapshot AS preco_unitario, pi.observacao,
        pi.status_preparo AS status, pi.criado_em, p.status AS pedido_status,
        cat.nome AS categoria_nome
        FROM pedido_itens pi
        JOIN pedidos p ON p.id = pi.pedido_id
        JOIN mesas m ON m.id = p.mesa_id
        LEFT JOIN comidas c ON c.id = pi.comida_id
        LEFT JOIN categorias cat ON cat.id = c.categoria_id
        ${where}
        ORDER BY p.criado_em, p.id, pi.id
    `, values);
    return kitchenOnly
        ? result.rows.filter((row) => !isBeverageCategory(row.categoria_nome, row.comida_nome) && row.status !== "entregue")
            .map(({ categoria_nome, ...row }) => row)
        : result.rows.map(({ categoria_nome, ...row }) => row);
}

export async function getFood(request, response) {
    try {
        const result = await foodRepository.getFood();
        return response.status(200).json(result);
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar o cardápio");
    }
}

export async function getFoodById(request, response) {
    try {
        const id = parsePositiveInteger(request.params.id, "id");
        const result = await database.query("SELECT * FROM comidas WHERE id = $1 AND ativa = TRUE", [id]);
        if (!result.rows[0]) throw httpError("Produto não encontrado", 404);
        return response.status(200).json({ food: result.rows[0], fillings: [] });
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar o produto");
    }
}

export async function getCategorias(request, response) {
    try {
        const result = await database.query("SELECT * FROM categorias WHERE ativa = TRUE ORDER BY ordem, id");
        return response.status(200).json(result.rows);
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar as categorias");
    }
}

export async function criarMesa(request, response) {
    try {
        const numero = parsePositiveInteger(request.body?.numero, "numero");
        const result = await database.query(
            "INSERT INTO mesas (numero, status) VALUES ($1, 'livre') RETURNING *",
            [numero]
        );
        return response.status(201).json(result.rows[0]);
    } catch (error) {
        if (error.code === "23505") return response.status(409).json({ error: "Já existe uma mesa com esse número" });
        return respondError(response, error, "Não foi possível criar a mesa");
    }
}

export async function listarMesas(request, response) {
    try {
        const result = await database.query(`
            WITH activity AS (
                SELECT p.mesa_id,
                       COALESCE(SUM(pi.quantidade - pi.quantidade_cancelada - COALESCE((
                           SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                       ), 0)), 0)::int AS item_count,
                       COALESCE(SUM(pi.preco_unitario_snapshot * (
                           pi.quantidade - pi.quantidade_cancelada - COALESCE((
                               SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                           ), 0)
                       )), 0)::numeric(12, 2) AS total,
                       MAX(p.criado_em) FILTER (WHERE pi.quantidade - pi.quantidade_cancelada - COALESCE((
                           SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                       ), 0) > 0) AS ultimo_pedido,
                       BOOL_OR(EXISTS (
                           SELECT 1 FROM pedido_itens paid_item
                           JOIN historico_itens hi ON hi.pedido_item_id = paid_item.id
                           WHERE paid_item.pedido_id = p.id
                             AND EXISTS (SELECT 1 FROM historico_itens hi WHERE hi.pedido_item_id = paid_item.id)
                       )) AS fechamento_parcial
                FROM pedidos p
                JOIN pedido_itens pi ON pi.pedido_id = p.id
                WHERE p.status = 'aberto' AND pi.status_preparo <> 'cancelado'
                GROUP BY p.mesa_id
            )
            SELECT m.*,
                   COALESCE(a.item_count, 0) AS itens_abertos,
                   COALESCE(a.total, 0)::numeric(12, 2) AS total_aberto,
                   a.ultimo_pedido,
                   CASE WHEN a.ultimo_pedido IS NULL THEN NULL
                       ELSE FLOOR(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - a.ultimo_pedido)) / 60)::int
                   END AS minutos_sem_pedido,
                   (a.item_count > 0 AND COALESCE(a.fechamento_parcial, FALSE)) AS fechamento_parcial,
                   (a.item_count > 0 AND imp.mesa_id IS NOT NULL) AS conta_impressa,
                   CASE
                       WHEN a.item_count > 0 AND (imp.mesa_id IS NOT NULL OR COALESCE(a.fechamento_parcial, FALSE))
                           THEN 'fechamento_pendente'
                       WHEN a.item_count > 0 AND a.ultimo_pedido <= CURRENT_TIMESTAMP - INTERVAL '30 minutes'
                           THEN 'inativa'
                       WHEN a.item_count > 0 THEN 'ocupada'
                       ELSE 'livre'
                   END AS estado_visual
            FROM mesas m
            LEFT JOIN activity a ON a.mesa_id = m.id
            LEFT JOIN mesa_impressoes imp ON imp.mesa_id = m.id
            ORDER BY m.numero
        `);
        return response.status(200).json(result.rows.map((row) => ({
            ...row,
            itens_abertos: Number(row.itens_abertos),
            total_aberto: Number(row.total_aberto),
            minutos_sem_pedido: row.minutos_sem_pedido === null ? null : Number(row.minutos_sem_pedido)
        })));
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar as mesas");
    }
}

export async function marcarContaImpressa(request, response) {
    const client = await database.connect();
    let transactionStarted = false;
    try {
        const mesaId = parsePositiveInteger(request.params.id, "id");
        const rawItemIds = request.body?.item_ids;
        if (!Array.isArray(rawItemIds) || rawItemIds.length < 1 || rawItemIds.length > 50) {
            throw httpError("Selecione ao menos um item válido para imprimir", 400);
        }
        const itemIds = [...new Set(rawItemIds.map((id) => parsePositiveInteger(id, "item_ids")))];
        if (itemIds.length !== rawItemIds.length) throw httpError("A seleção contém itens duplicados", 400);
        await client.query("BEGIN");
        transactionStarted = true;
        await getTableAndLock(client, mesaId);
        const matchingItems = await client.query(`
            SELECT pi.id
            FROM pedido_itens pi
            JOIN pedidos p ON p.id = pi.pedido_id
            WHERE p.mesa_id = $1 AND p.status = 'aberto'
              AND pi.id = ANY($2::bigint[])
              AND pi.status_preparo <> 'cancelado'
              AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
                  SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
              ), 0) > 0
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
        await client.query("COMMIT");
        transactionStarted = false;
        return response.status(200).json({ message: "Impressão registrada sem fechar a conta", mesa_id: mesaId });
    } catch (error) {
        await rollback(client, transactionStarted, "registro de impressão");
        return respondError(response, error, "Não foi possível registrar a impressão");
    } finally {
        client.release();
    }
}

export async function atualizarMesa(request, response) {
    const client = await database.connect();
    let transactionStarted = false;
    try {
        const mesaId = parsePositiveInteger(request.params.id, "id");
        const status = String(request.body?.status || "").trim().toLowerCase();
        if (!new Set(["livre", "ocupada"]).has(status)) throw httpError("Status da mesa inválido", 400);
        await client.query("BEGIN");
        transactionStarted = true;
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
        await client.query("COMMIT");
        transactionStarted = false;
        return response.status(200).json(result.rows[0]);
    } catch (error) {
        await rollback(client, transactionStarted, "atualização de mesa");
        return respondError(response, error, "Não foi possível atualizar a mesa");
    } finally {
        client.release();
    }
}

export async function deletarMesa(request, response) {
    try {
        const mesaId = parsePositiveInteger(request.params.id, "id");
        const result = await database.query(`
            DELETE FROM mesas m
            WHERE m.id = $1
            AND NOT EXISTS (SELECT 1 FROM pedidos p WHERE p.mesa_id = m.id)
            RETURNING m.id
        `, [mesaId]);
        if (!result.rows[0]) throw httpError("Mesa inexistente ou referenciada por pedidos", 409);
        return response.status(200).json({ message: "Mesa removida" });
    } catch (error) {
        return respondError(response, error, "Não foi possível remover a mesa");
    }
}

export async function criarPedido(request, response) {
    const client = await database.connect();
    let transactionStarted = false;
    try {
        if (!["garcom", "admin"].includes(request.auth?.role)) {
            throw httpError("Seu perfil não pode registrar pedidos", 403);
        }
        const mesaId = parsePositiveInteger(request.body?.mesa_id, "mesa_id");
        const rawItems = request.body?.itens;

        if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 50) {
            throw httpError("Informe de 1 a 50 itens no pedido", 400);
        }
        const normalizedItems = rawItems.map((item) => ({
            comidaId: parsePositiveInteger(item?.comida_id, "comida_id"),
            quantidade: parsePositiveInteger(item?.quantidade, "quantidade"),
            observacao: normalizeObservation(item?.observacao)
        }));
        const groupedItems = new Map();
        for (const item of normalizedItems) {
            const key = JSON.stringify([item.comidaId, item.observacao]);
            const existing = groupedItems.get(key);
            const combinedQuantity = (existing?.quantidade || 0) + item.quantidade;
            if (!Number.isSafeInteger(combinedQuantity)) throw httpError("A quantidade total do produto excede o limite permitido", 400);
            groupedItems.set(key, { ...item, quantidade: combinedQuantity });
        }
        const items = [...groupedItems.values()];
        const requestNickname = request.get("X-Waiter-Nickname");
        const nickname = request.auth.role === "garcom"
            ? normalizeWaiterNickname(requestNickname || request.body?.garcom_nickname)
            : "Administração";
        if (request.auth.role === "garcom" && request.body?.garcom_nickname
            && normalizeWaiterNickname(request.body.garcom_nickname) !== nickname) {
            throw httpError("O apelido do pedido não corresponde à sessão do garçom", 403);
        }

        const key = String(request.get("Idempotency-Key") || "").trim();

        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
            throw httpError("Idempotency-Key UUID é obrigatório", 400);
        }
        const canonicalItems = [...items].sort((a, b) => a.comidaId - b.comidaId || a.observacao.localeCompare(b.observacao) || a.quantidade - b.quantidade);
        const fingerprint = createHash("sha256").update(JSON.stringify({
            mesa_id: mesaId,
            garcom_nickname: nickname,
            itens: canonicalItems
        })).digest("hex");

        await client.query("BEGIN");
        transactionStarted = true;
        const reservation = await client.query(`
            INSERT INTO pedidos_requisicoes (chave, fingerprint, resposta)
            VALUES ($1, $2, NULL)
            ON CONFLICT (chave) DO NOTHING
            RETURNING chave
        `, [key, fingerprint]);
        if (!reservation.rows.length) {
            const previous = await client.query("SELECT fingerprint, resposta FROM pedidos_requisicoes WHERE chave = $1 FOR UPDATE", [key]);
            if (!previous.rows[0]) throw new Error("Não foi possível recuperar a requisição idempotente");
            if (previous.rows[0].fingerprint !== fingerprint) throw httpError("Idempotency-Key já usada com outro conteúdo", 409);
            if (!previous.rows[0].resposta) throw httpError("Requisição ainda em processamento", 409);
            await client.query("COMMIT");
            transactionStarted = false;
            return response.status(200).json({ ...previous.rows[0].resposta, replayed: true });
        }

        const mesa = await getTableAndLock(client, mesaId);
        if (mesa.status === "livre") {
            await client.query("DELETE FROM mesa_impressoes WHERE mesa_id = $1", [mesaId]);
        }
        const pedidoResult = await client.query(
            "INSERT INTO pedidos (mesa_id, garcom_nickname, status) VALUES ($1, $2, 'aberto') RETURNING id, mesa_id, status, criado_em",
            [mesaId, nickname]
        );
        const pedido = pedidoResult.rows[0];
        const createdItems = [];
        for (const item of items) {
            const foodResult = await client.query(
                `SELECT comidas.id, comidas.nome, comidas.preco, categorias.nome AS categoria_nome
                FROM comidas
                LEFT JOIN categorias ON categorias.id = comidas.categoria_id
                WHERE comidas.id = $1 AND comidas.ativa = TRUE
                FOR SHARE OF comidas`,
                [item.comidaId]
            );
            const food = foodResult.rows[0];
            if (!food) throw httpError(`Produto ${item.comidaId} não encontrado ou inativo`, 404);
            const isBeverage = isBeverageCategory(food.categoria_nome, food.nome);
            const priceCents = parseCurrencyCents(String(food.preco), "Preço do cardápio", { allowZero: false });
            const inserted = await client.query(`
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
                isBeverage ? "entregue" : "pendente"
            ]);
            const row = inserted.rows[0];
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
                INSERT INTO pedidos_notificacoes
                    (tipo, pedido_id, mesa_numero, garcom_nickname)
                VALUES ('pedido_recebido', $1, $2, $3)
                ON CONFLICT (tipo, pedido_id) DO NOTHING
            `, [pedido.id, mesa.numero, nickname]);
        }
        await client.query("UPDATE mesas SET status = 'ocupada' WHERE id = $1", [mesaId]);
        const resultBody = { message: "Pedido registrado", pedido: { id: pedido.id, mesa_id: mesaId }, pedidos: createdItems, replayed: false };
        await client.query("UPDATE pedidos_requisicoes SET resposta = $1::jsonb WHERE chave = $2", [JSON.stringify(resultBody), key]);
        await client.query("COMMIT");
        transactionStarted = false;
        return response.status(201).json(resultBody);
    } catch (error) {
        await rollback(client, transactionStarted, "criação de pedido");
        return respondError(response, error, "Não foi possível registrar o pedido");
    } finally {
        client.release();
    }
}

export async function listarPedidosAtivos(request, response) {
    try {
        const rows = await getItemViewRows(database, { kitchenOnly: true });
        return response.status(200).json(rows);
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar os pedidos ativos");
    }
}

export async function listarNotificacoesPedidos(request, response) {
    try {
        const cursor = request.query.cursor;
        if (cursor !== undefined && (typeof cursor !== "string"
            || !/^\d{1,19}$/.test(cursor) || BigInt(cursor) > 9223372036854775807n)) {
            throw httpError("Cursor de notificações inválido", 400);
        }
        const nickname = request.auth.role === "garcom"
            ? normalizeWaiterNickname(request.get("X-Waiter-Nickname"))
            : null;
        if (cursor === undefined) {
            const result = await database.query(
                "SELECT COALESCE(MAX(id), 0)::text AS cursor FROM pedidos_notificacoes"
            );
            return response.status(200).json({ cursor: result.rows[0].cursor, events: [] });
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
                           OR ($2 = 'garcom' AND visible.tipo = 'pedido_pronto'
                               AND visible.garcom_nickname = $3)
                       )
                   ), '[]'::json) AS events
        `, [cursor, request.auth.role, nickname]);
        return response.status(200).json(result.rows[0]);
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar as notificações");
    }
}

export async function listarPedidos(request, response) {
    try {
        const mesaId = parsePositiveInteger(request.params.mesaId, "mesaId");
        const rows = await getItemViewRows(database, { mesaId, activeOnly: true });
        return response.status(200).json(rows);
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar os pedidos da mesa");
    }
}

export async function listarMeusPedidos(request, response) {
    try {
        const nickname = normalizeWaiterNickname(request.get("X-Waiter-Nickname"));
        const result = await database.query(`
            SELECT pi.id, pi.id AS pedido_id, p.id AS pedido_cabecalho_id,
                   p.mesa_id, m.numero AS mesa_numero, pi.comida_id,
                   pi.produto_nome_snapshot AS comida_nome,
                   pi.quantidade - pi.quantidade_cancelada - COALESCE((
                       SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                   ), 0) AS quantidade,
                   pi.preco_unitario_snapshot AS preco_unitario, pi.observacao,
                   pi.status_preparo AS status, p.criado_em, p.garcom_nickname,
                   p.status AS pedido_status
            FROM pedidos p
            JOIN pedido_itens pi ON pi.pedido_id = p.id
            JOIN mesas m ON m.id = p.mesa_id
            WHERE (
                p.garcom_nickname = $1
                OR (p.garcom_nickname = 'Administração' AND p.status = 'aberto')
            )
              AND pi.status_preparo <> 'cancelado'
              AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
                  SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
              ), 0) > 0
            ORDER BY p.criado_em DESC, p.id DESC, pi.id
        `, [nickname]);
        return response.status(200).json(result.rows);
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar seus pedidos");
    }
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

export async function atualizarPedido(request, response) {
    const client = await database.connect();
    let transactionStarted = false;
    try {
        const itemId = parsePositiveInteger(request.params.id, "id");
        const quantity = request.body?.quantidade === undefined ? null : parsePositiveInteger(request.body.quantidade, "quantidade");
        const nextStatus = request.body?.status === undefined ? null : validateItemStatus(request.body.status);
        const role = request.auth?.role;
        if (quantity !== null && !["garcom", "admin"].includes(role)) {
            throw httpError("Seu perfil não pode alterar a quantidade", 403);
        }
        if (nextStatus !== null && !["cozinha", "garcom", "admin"].includes(role)) throw httpError("Seu perfil não pode atualizar o status do pedido", 403);
        if (role === "cozinha" && nextStatus !== null && !["em_preparo", "pronto"].includes(nextStatus)) {
            throw httpError("A cozinha só pode marcar pedidos como em preparo ou prontos", 403);
        }
        if (role === "garcom" && (quantity !== null || nextStatus !== "entregue")) {
            throw httpError("O garçom só pode confirmar a entrega de pedidos prontos", 403);
        }
        if (quantity === null && nextStatus === null) throw httpError("Nenhuma alteração informada", 400);

        await client.query("BEGIN");
        transactionStarted = true;
        const { mesaId, item } = await lockItemAndMesa(client, itemId);
        if (item.pedido_status !== "aberto") throw httpError("O pedido não está aberto", 409);
        if (role === "garcom") {
            if (item.garcom_nickname !== "Administração") {
                const nickname = normalizeWaiterNickname(request.get("X-Waiter-Nickname"));
                if (nickname !== item.garcom_nickname) throw httpError("Este pedido pertence a outro garçom", 403);
            }
            if (item.status_preparo !== "pronto" || nextStatus !== "entregue") {
                throw httpError("Só é possível entregar um pedido que esteja pronto", 409);
            }
        }
        if (quantity !== null && (item.status_preparo !== "pendente" || item.cancelado_em)) {
            throw httpError("Só é possível alterar a quantidade de um item pendente", 409);
        }
        if (quantity !== null) {
            const paidResult = await client.query(
                "SELECT COALESCE(SUM(quantidade), 0)::int AS quantidade_paga FROM historico_itens WHERE pedido_item_id = $1",
                [itemId]
            );
            if (quantity < Number(item.quantidade_cancelada) + Number(paidResult.rows[0].quantidade_paga)) {
                throw httpError("A quantidade não pode ficar abaixo das unidades pagas ou canceladas", 409);
            }
        }
        const values = [];
        const updates = [];
        if (quantity !== null) { values.push(quantity); updates.push(`quantidade = $${values.length}`); }
        if (nextStatus !== null) {
            ensureItemTransition(item.status_preparo, nextStatus);
            values.push(nextStatus);
            updates.push(`status_preparo = $${values.length}`);
            if (nextStatus === "cancelado") {
                updates.push("cancelado_em = CURRENT_TIMESTAMP");
            }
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
        await client.query("COMMIT");
        transactionStarted = false;
        return response.status(200).json(updated.rows[0]);
    } catch (error) {
        await rollback(client, transactionStarted, "atualização de item");
        return respondError(response, error, "Não foi possível atualizar o item do pedido");
    } finally {
        client.release();
    }
}

export async function deletarPedido(request, response) {
    const client = await database.connect();
    let transactionStarted = false;
    try {
        if (!["garcom", "admin"].includes(request.auth?.role)) {
            throw httpError("Seu perfil não pode cancelar itens", 403);
        }
        const itemId = parsePositiveInteger(request.params.id, "id");
        const requestedQuantity = request.body?.quantidade === undefined
            ? null
            : parsePositiveInteger(request.body.quantidade, "quantidade");
        await client.query("BEGIN");
        transactionStarted = true;
        const { mesaId, item } = await lockItemAndMesa(client, itemId);
        if (item.pedido_status !== "aberto") throw httpError("O pedido não está aberto", 409);
        if (item.status_preparo === "cancelado") throw httpError("O item já foi cancelado", 409);
        if (item.status_preparo === "entregue" && request.auth?.role !== "admin") {
            throw httpError("Não é possível cancelar um item já entregue", 409);
        }
        const paidResult = await client.query(
            "SELECT COALESCE(SUM(quantidade), 0)::int AS quantidade_paga FROM historico_itens WHERE pedido_item_id = $1",
            [itemId]
        );
        const remainingQuantity = Number(item.quantidade) - Number(item.quantidade_cancelada)
            - Number(paidResult.rows[0].quantidade_paga);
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
        if (cancelsAllRemaining) await finalizeOrderIfNoOpenItems(client, item.pedido_id);
        const mesaStatus = await setMesaStatusFromOpenOrders(client, mesaId);
        await client.query("COMMIT");
        transactionStarted = false;
        return response.status(200).json({
            message: cancelQuantity === 1 ? "Uma unidade cancelada" : `${cancelQuantity} unidades canceladas`,
            item: updated.rows[0],
            quantidade_cancelada_agora: cancelQuantity,
            mesa_status: mesaStatus
        });
    } catch (error) {
        await rollback(client, transactionStarted, "cancelamento de item");
        return respondError(response, error, "Não foi possível cancelar o item");
    } finally {
        client.release();
    }
}

function formatMoney(cents) {
    return (cents / 100).toFixed(2);
}

export async function listarContasAbertas(request, response) {
    try {
        const result = await database.query(`
            SELECT m.id AS mesa_id, m.numero AS mesa_numero, m.status AS mesa_status,
                   COALESCE(SUM(pi.quantidade - pi.quantidade_cancelada - COALESCE((
                       SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                   ), 0)) FILTER (WHERE pi.status_preparo <> 'cancelado'), 0)::int AS itens,
                   COUNT(pi.id) FILTER (WHERE pi.status_preparo NOT IN ('cancelado', 'entregue')
                       AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
                           SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                       ), 0) > 0)::int AS itens_bloqueando_fechamento,
                   COALESCE(SUM(pi.preco_unitario_snapshot * (
                       pi.quantidade - pi.quantidade_cancelada - COALESCE((
                           SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                       ), 0)
                   )) FILTER (WHERE pi.status_preparo = 'entregue'), 0)::numeric(12,2) AS total
            FROM mesas m
            JOIN pedidos p ON p.mesa_id = m.id AND p.status = 'aberto'
            JOIN pedido_itens pi ON pi.pedido_id = p.id
            GROUP BY m.id, m.numero, m.status
            HAVING SUM(pi.quantidade - pi.quantidade_cancelada - COALESCE((
                SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
            ), 0)) FILTER (WHERE pi.status_preparo <> 'cancelado') > 0
            ORDER BY m.numero
        `);
        return response.status(200).json(result.rows.map((row) => ({
            ...row,
            total: Number(row.total)
        })));
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar as contas abertas");
    }
}

export async function detalharConta(request, response) {
    try {
        const mesaId = parsePositiveInteger(request.params.mesaId, "mesaId");
        const mesaResult = await database.query("SELECT id, numero, status FROM mesas WHERE id = $1", [mesaId]);
        if (!mesaResult.rows[0]) throw httpError("Mesa não encontrada", 404);
        await markOpenBeveragesAsDelivered(database, mesaId);
        const result = await database.query(`
            SELECT p.id AS pedido_cabecalho_id, pi.id AS pedido_item_id,
                   pi.comida_id, pi.produto_nome_snapshot AS produto,
                   pi.quantidade AS quantidade_original,
                   pi.quantidade_cancelada,
                   COALESCE((SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id), 0)::int AS quantidade_paga,
                   pi.quantidade - pi.quantidade_cancelada - COALESCE((
                       SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                   ), 0) AS quantidade,
                   pi.preco_unitario_snapshot AS preco_unitario,
                   pi.preco_unitario_snapshot * (
                       pi.quantidade - pi.quantidade_cancelada - COALESCE((
                           SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                       ), 0)
                   ) AS subtotal,
                   pi.observacao, pi.status_preparo AS status, pi.criado_em,
                   CASE WHEN $2::boolean THEN p.garcom_nickname END AS garcom_nickname
            FROM pedidos p JOIN pedido_itens pi ON pi.pedido_id = p.id
            WHERE p.mesa_id = $1 AND p.status = 'aberto'
              AND pi.status_preparo <> 'cancelado'
              AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
                  SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
              ), 0) > 0
            ORDER BY p.criado_em, p.id, pi.id
        `, [mesaId, request.auth?.role === "admin"]);
        if (!result.rows.length) throw httpError("Conta aberta não encontrada", 404);
        const items = result.rows.map((row) => ({
            ...row,
            quantidade: Number(row.quantidade),
            preco_unitario: Number(row.preco_unitario),
            subtotal: Number(row.subtotal)
        }));
        const dueCents = items.reduce((sum, item) => item.status === "entregue"
            ? sum + parseCurrencyCents(item.preco_unitario, "Preço registrado", { allowZero: false }) * item.quantidade
            : sum, 0);
        const blockers = items.filter((item) => item.status !== "entregue").length;
        return response.status(200).json({
            mesa: mesaResult.rows[0],
            itens: items,
            subtotal_entregue: dueCents / 100,
            total: dueCents / 100,
            itens_bloqueando_fechamento: blockers,
            pode_fechar: blockers === 0
        });
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar a conta");
    }
}

export async function listarRelatorioCaixa(request, response) {
    try {
        let reportDate = request.query.data;
        if (reportDate === undefined) {
            const currentDate = await database.query("SELECT CURRENT_DATE::text AS today");
            reportDate = currentDate.rows[0].today;
        }
        const parsedReportDate = typeof reportDate === "string" ? new Date(`${reportDate}T00:00:00.000Z`) : null;
        if (typeof reportDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)
            || Number.isNaN(parsedReportDate?.getTime())
            || parsedReportDate.toISOString().slice(0, 10) !== reportDate) {
            throw httpError("Informe uma data válida no formato AAAA-MM-DD", 400);
        }
        const [historyResult, cashResult] = await Promise.all([
            database.query(`
                SELECT h.id, h.numero_mesa_snapshot AS mesa_numero,
                       h.subtotal_bruto AS subtotal, h.desconto, h.total, h.criado_em,
                       COALESCE((
                           SELECT json_agg(json_build_object(
                               'forma_pagamento', pd.forma_pagamento,
                               'valor', pd.valor,
                               'valor_recebido', pd.valor_recebido,
                               'troco', pd.troco
                           ) ORDER BY pd.id)
                           FROM pagamentos_declarados pd
                           WHERE pd.historico_id = h.id
                       ), '[]'::json) AS pagamentos,
                       COALESCE((
                           SELECT json_agg(DISTINCT p.garcom_nickname ORDER BY p.garcom_nickname)
                           FROM historico_itens hi
                           JOIN pedido_itens pi ON pi.id = hi.pedido_item_id
                           JOIN pedidos p ON p.id = pi.pedido_id
                           WHERE hi.historico_id = h.id
                       ), '[]'::json) AS garcons
                FROM historico_pedidos h
                WHERE h.criado_em >= $1::date
                  AND h.criado_em < $1::date + INTERVAL '1 day'
                ORDER BY h.criado_em DESC, h.id DESC
            `, [reportDate]),
            database.query(`
                SELECT COALESCE(SUM(valor), 0)::numeric(12, 2) AS total_dinheiro
                FROM pagamentos_declarados pd
                JOIN historico_pedidos h ON h.id = pd.historico_id
                WHERE pd.forma_pagamento = 'dinheiro'
                  AND h.criado_em >= $1::date
                  AND h.criado_em < $1::date + INTERVAL '1 day'
            `, [reportDate])
        ]);
        const paymentTotals = await database.query(`
            SELECT pd.forma_pagamento, COALESCE(SUM(pd.valor), 0)::numeric(12, 2) AS total
            FROM pagamentos_declarados pd
            JOIN historico_pedidos h ON h.id = pd.historico_id
            WHERE h.criado_em >= $1::date AND h.criado_em < $1::date + INTERVAL '1 day'
            GROUP BY pd.forma_pagamento ORDER BY pd.forma_pagamento
        `, [reportDate]);
        return response.status(200).json({
            data: reportDate,
            total_dinheiro: Number(cashResult.rows[0].total_dinheiro),
            total_geral: historyResult.rows.reduce((sum, row) => sum + Number(row.total), 0),
            totais_por_forma: paymentTotals.rows.map((row) => ({
                forma_pagamento: row.forma_pagamento,
                total: Number(row.total)
            })),
            fechamentos: historyResult.rows.map((row) => ({
                ...row,
                subtotal: Number(row.subtotal),
                desconto: Number(row.desconto),
                total: Number(row.total),
                pagamentos: row.pagamentos,
                garcons: request.auth?.role === "admin" ? row.garcons : []
            }))
        });
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar o relatório do caixa");
    }
}

function normalizePayments(rawPayments) {
    if (!Array.isArray(rawPayments) || rawPayments.length > 10) throw httpError("Informe uma lista válida de pagamentos", 400);
    const payments = rawPayments.map((entry, index) => {
        const method = String(entry?.forma_pagamento || "").trim().toLowerCase();
        if (!PAYMENT_METHODS.has(method)) throw httpError(`Forma de pagamento inválida no item ${index + 1}`, 400);
        const amountCents = parseCurrencyCents(entry?.valor, `Valor do pagamento ${index + 1}`, { allowZero: false });
        if (method !== "dinheiro" && entry?.valor_recebido !== undefined) {
            throw httpError(`Valor recebido só se aplica a pagamentos em dinheiro (item ${index + 1})`, 400);
        }
        const receivedCents = method === "dinheiro"
            ? entry?.valor_recebido === undefined
                ? amountCents
                : parseCurrencyCents(entry.valor_recebido, `Valor recebido ${index + 1}`, { allowZero: false })
            : null;
        if (receivedCents !== null && receivedCents < amountCents) {
            throw httpError(`O valor recebido em dinheiro no item ${index + 1} é insuficiente`, 400);
        }
        return {
            forma_pagamento: method,
            valor_centavos: amountCents,
            valor_recebido_centavos: receivedCents,
            troco_centavos: receivedCents === null ? 0 : receivedCents - amountCents
        };
    }).sort((a, b) => a.forma_pagamento.localeCompare(b.forma_pagamento)
        || a.valor_centavos - b.valor_centavos
        || (a.valor_recebido_centavos ?? 0) - (b.valor_recebido_centavos ?? 0));
    return payments;
}

export async function fecharConta(request, response) {
    const client = await database.connect();
    let transactionStarted = false;
    try {
        const mesaId = parsePositiveInteger(request.body?.mesa_id, "mesa_id");
        const discountCents = parseCurrencyCents(request.body?.desconto ?? 0, "Desconto");
        const payments = normalizePayments(request.body?.pagamentos);
        const requestedItemIds = request.body?.item_ids;
        const requestedQuantities = request.body?.item_quantities;
        if (requestedItemIds !== undefined && (!Array.isArray(requestedItemIds) || !requestedItemIds.length)) {
            throw httpError("Selecione ao menos um item para fechar", 400);
        }
        if (requestedQuantities !== undefined && (!requestedQuantities || typeof requestedQuantities !== "object"
            || Array.isArray(requestedQuantities))) {
            throw httpError("Informe quantidades válidas para os itens selecionados", 400);
        }
        const quantityEntries = requestedQuantities === undefined ? [] : Object.entries(requestedQuantities)
            .map(([id, quantity]) => [parsePositiveInteger(id, "item_quantities"), parsePositiveInteger(quantity, "item_quantities")]);
        if (requestedQuantities !== undefined && !quantityEntries.length) {
            throw httpError("Selecione ao menos uma unidade para fechar", 400);
        }
        if (new Set(quantityEntries.map(([id]) => id)).size !== quantityEntries.length) {
            throw httpError("A seleção contém itens duplicados", 400);
        }
        const quantitiesByItem = new Map(quantityEntries);
        const requestedIds = requestedItemIds === undefined
            ? quantityEntries.map(([id]) => id)
            : requestedItemIds.map((id) => parsePositiveInteger(id, "item_ids"));
        const itemIds = requestedItemIds === undefined && requestedQuantities === undefined
            ? null
            : [...new Set(requestedIds)].sort((a, b) => a - b);
        if (itemIds && requestedItemIds && itemIds.length !== requestedItemIds.length) {
            throw httpError("A lista de itens selecionados contém duplicatas", 400);
        }
        if (quantitiesByItem.size && itemIds?.some((id) => !quantitiesByItem.has(id))) {
            throw httpError("Informe a quantidade para cada item selecionado", 400);
        }
        if (itemIds && [...quantitiesByItem.keys()].some((id) => !itemIds.includes(id))) {
            throw httpError("A seleção contém quantidades para itens não selecionados", 400);
        }
        if (!itemIds && quantitiesByItem.size) throw httpError("Selecione itens para fechar", 400);
        const key = String(request.get("Idempotency-Key") || "").trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
            throw httpError("Idempotency-Key UUID é obrigatório", 400);
        }
        const closeIdentity = {
            mesa_id: mesaId,
            desconto_centavos: discountCents,
            pagamentos: payments
        };
        if (itemIds) closeIdentity.item_ids = itemIds;
        if (quantitiesByItem.size) closeIdentity.item_quantities = [...quantitiesByItem.entries()];
        const fingerprint = createHash("sha256").update(JSON.stringify(closeIdentity)).digest("hex");

        await client.query("BEGIN");
        transactionStarted = true;
        const reservation = await client.query(`
            INSERT INTO caixa_fechamentos (chave, fingerprint, resposta)
            VALUES ($1, $2, NULL)
            ON CONFLICT (chave) DO NOTHING
            RETURNING chave
        `, [key, fingerprint]);
        if (!reservation.rows.length) {
            const previous = await client.query("SELECT fingerprint, resposta FROM caixa_fechamentos WHERE chave = $1 FOR UPDATE", [key]);
            if (!previous.rows[0]) throw new Error("Não foi possível recuperar o fechamento idempotente");
            if (previous.rows[0].fingerprint !== fingerprint) throw httpError("Idempotency-Key já usada para outro fechamento", 409);
            if (!previous.rows[0].resposta) throw httpError("Fechamento ainda em processamento", 409);
            await client.query("COMMIT");
            transactionStarted = false;
            return response.status(200).json({ ...previous.rows[0].resposta, replayed: true });
        }

        const mesa = await getTableAndLock(client, mesaId);
        const orderResult = await client.query(`
            SELECT id, mesa_id, status FROM pedidos
            WHERE mesa_id = $1 AND status = 'aberto'
            ORDER BY id FOR UPDATE
        `, [mesaId]);
        if (!orderResult.rows.length) throw httpError("Nenhum pedido aberto para fechar", 409);
        const orderIds = orderResult.rows.map((row) => row.id);
        const itemResult = await client.query(`
            SELECT pi.*, p.status AS pedido_status,
                   COALESCE((SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id), 0)::int AS quantidade_paga,
                   pi.quantidade - pi.quantidade_cancelada - COALESCE((
                       SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                   ), 0)::int AS quantidade_restante
            FROM pedido_itens pi JOIN pedidos p ON p.id = pi.pedido_id
            WHERE p.id = ANY($1::bigint[])
              AND pi.status_preparo <> 'cancelado'
              AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
                  SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
              ), 0) > 0
              AND ($2::bigint[] IS NULL OR pi.id = ANY($2::bigint[]))
            ORDER BY p.id, pi.id
            FOR UPDATE OF p, pi
        `, [orderIds, itemIds]);
        if (itemIds && itemResult.rows.length !== itemIds.length) {
            throw httpError("Um ou mais itens selecionados não pertencem à conta aberta", 409);
        }
        const nonCancelled = itemResult.rows.map((item) => {
            const closeQuantity = quantitiesByItem.get(Number(item.id)) ?? Number(item.quantidade_restante);
            if (closeQuantity > Number(item.quantidade_restante)) {
                throw httpError(`A quantidade selecionada do item ${item.id} excede as unidades pendentes`, 409);
            }
            return { ...item, quantidade_fechamento: closeQuantity };
        });
        if (!nonCancelled.length) {
            if (itemIds) throw httpError("Selecione ao menos um item ainda aberto para fechar", 409);
            const finalizedOrders = [];
            for (const orderId of orderIds) {
                finalizedOrders.push(await finalizeOrderIfNoOpenItems(client, orderId));
            }
            await setMesaStatusFromOpenOrders(client, mesaId);
            const previouslyPaid = finalizedOrders.includes("fechado");
            const body = {
                message: previouslyPaid
                    ? "Conta finalizada; nenhuma nova cobrança foi registrada"
                    : "Todos os itens foram cancelados; nenhuma cobrança foi registrada",
                closed: previouslyPaid,
                mesa_id: mesaId,
                replayed: false
            };
            await client.query("UPDATE caixa_fechamentos SET resposta = $1::jsonb WHERE chave = $2", [JSON.stringify(body), key]);
            await client.query("COMMIT");
            transactionStarted = false;
            return response.status(200).json(body);
        }
        const blockers = nonCancelled.filter((item) => item.status_preparo !== "entregue");
        if (blockers.length) {
            throw httpError("Não é possível fechar: todos os itens selecionados devem estar entregues", 409);
        }

        const subtotalCents = nonCancelled.reduce((sum, item) =>
            sum + parseCurrencyCents(String(item.preco_unitario_snapshot), "Preço registrado", { allowZero: false }) * item.quantidade_fechamento, 0);
        if (discountCents > subtotalCents) throw httpError("O desconto não pode exceder o subtotal", 400);
        const totalCents = subtotalCents - discountCents;
        const paidCents = payments.reduce((sum, payment) => sum + payment.valor_centavos, 0);
        if ((totalCents > 0 && payments.length === 0) || paidCents !== totalCents) {
            throw httpError("A soma dos pagamentos deve ser exatamente igual ao total devido", 400);
        }

        const historyResult = await client.query(`
            INSERT INTO historico_pedidos
                (mesa_id, numero_mesa_snapshot, subtotal_bruto, desconto, total)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING *
        `, [mesaId, mesa.numero, formatMoney(subtotalCents), formatMoney(discountCents), formatMoney(totalCents)]);
        const history = historyResult.rows[0];
        for (const item of nonCancelled) {
            const unitCents = parseCurrencyCents(String(item.preco_unitario_snapshot), "Preço registrado", { allowZero: false });
            await client.query(`
                INSERT INTO historico_itens
                    (historico_id, pedido_item_id, produto_nome, quantidade, preco_unitario, subtotal, observacao)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
            `, [history.id, item.id, item.produto_nome_snapshot, item.quantidade_fechamento,
                formatMoney(unitCents), formatMoney(unitCents * item.quantidade_fechamento), item.observacao]);
        }
        for (const payment of payments) {
            await client.query(`
                INSERT INTO pagamentos_declarados (historico_id, forma_pagamento, valor, valor_recebido, troco)
                VALUES ($1, $2, $3, $4, $5)
            `, [
                history.id,
                payment.forma_pagamento,
                formatMoney(payment.valor_centavos),
                payment.valor_recebido_centavos === null ? null : formatMoney(payment.valor_recebido_centavos),
                formatMoney(payment.troco_centavos)
            ]);
        }
        await client.query(`
            UPDATE pedidos p SET status = 'fechado', historico_id = $1
            WHERE p.id = ANY($2::bigint[]) AND p.status = 'aberto'
              AND NOT EXISTS (
                  SELECT 1 FROM pedido_itens pi
                  WHERE pi.pedido_id = p.id AND pi.status_preparo <> 'cancelado'
                    AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
                        SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                    ), 0) > 0
              )
        `, [history.id, orderIds]);
        await setMesaStatusFromOpenOrders(client, mesaId);
        const remainingResult = await client.query(`
            SELECT EXISTS (
                SELECT 1 FROM pedidos p
                JOIN pedido_itens pi ON pi.pedido_id = p.id
                WHERE p.mesa_id = $1 AND p.status = 'aberto'
                  AND pi.status_preparo <> 'cancelado'
                  AND pi.quantidade - pi.quantidade_cancelada - COALESCE((
                      SELECT SUM(hi.quantidade) FROM historico_itens hi WHERE hi.pedido_item_id = pi.id
                  ), 0) > 0
            ) AS has_remaining_items
        `, [mesaId]);
        const hasRemainingItems = remainingResult.rows[0].has_remaining_items;
        const resultBody = {
            message: hasRemainingItems ? "Pagamento parcial registrado; a conta continua aberta" : "Conta fechada com sucesso",
            closed: !hasRemainingItems,
            historico: history,
            total: totalCents / 100,
            pagamentos: payments.map((payment) => ({
                forma_pagamento: payment.forma_pagamento,
                valor: payment.valor_centavos / 100,
                ...(payment.valor_recebido_centavos === null ? {} : {
                    valor_recebido: payment.valor_recebido_centavos / 100,
                    troco: payment.troco_centavos / 100
                })
            })),
            replayed: false
        };
        await client.query("UPDATE caixa_fechamentos SET resposta = $1::jsonb WHERE chave = $2", [JSON.stringify(resultBody), key]);
        await client.query("COMMIT");
        transactionStarted = false;
        return response.status(201).json(resultBody);
    } catch (error) {
        await rollback(client, transactionStarted, "fechamento de conta");
        return respondError(response, error, "Não foi possível fechar a conta");
    } finally {
        client.release();
    }
}

export async function getHistory(request, response) {
    try {
        const result = await database.query(`
            SELECT h.*, COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
                'id', hi.id, 'produto', hi.produto_nome, 'quantidade', hi.quantidade,
                'preco_unitario', hi.preco_unitario, 'subtotal', hi.subtotal,
                'observacao', hi.observacao
            )) FILTER (WHERE hi.id IS NOT NULL), '[]'::jsonb) AS itens,
            COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
                'forma_pagamento', pd.forma_pagamento, 'valor', pd.valor
            )) FILTER (WHERE pd.id IS NOT NULL), '[]'::jsonb) AS pagamentos
            FROM historico_pedidos h
            LEFT JOIN historico_itens hi ON hi.historico_id = h.id
            LEFT JOIN pagamentos_declarados pd ON pd.historico_id = h.id
            GROUP BY h.id
            ORDER BY h.criado_em DESC LIMIT 100
        `);
        return response.status(200).json(result.rows);
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar o histórico");
    }
}
