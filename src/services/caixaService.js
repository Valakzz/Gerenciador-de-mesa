import { createHash } from "node:crypto";
import { database } from "../config/database.js";
import { httpError } from "../lib/errors.js";
import { withTransaction } from "../lib/transaction.js";
import { formatMoney, parseCurrencyCents, parsePositiveInteger, requireIdempotencyKey } from "../lib/validators.js";
import {
    finalizeOrderIfNoOpenItems,
    getTableAndLock,
    hasOpenItems,
    OPEN_QTY,
    PAID_QTY,
    reserveIdempotencyKey,
    setMesaStatusFromOpenOrders,
    storeIdempotentResponse
} from "./orderState.js";

const PAYMENT_METHODS = new Set(["dinheiro", "cartao_debito", "cartao_credito", "pix"]);
/** Taxa de serviço opcional, cobrada sobre o valor já com desconto. */
export const SERVICE_FEE_PERCENT = 10;

export function serviceFeeCents(baseCents) {
    return Math.round((baseCents * SERVICE_FEE_PERCENT) / 100);
}

/** Pagamentos parciais da conta atual da mesa (ainda não concluída). */
const PENDING_PARTIALS_SQL = `
    SELECT h.id, h.criado_em,
           h.subtotal_bruto AS subtotal, h.desconto, h.taxa_servico, h.total,
           COALESCE((
               SELECT json_agg(json_build_object(
                   'produto', hi.produto_nome, 'quantidade', hi.quantidade, 'subtotal', hi.subtotal
               ) ORDER BY hi.id)
               FROM historico_itens hi WHERE hi.historico_id = h.id
           ), '[]'::json) AS itens,
           COALESCE((
               SELECT json_agg(json_build_object('forma_pagamento', pd.forma_pagamento, 'valor', pd.valor) ORDER BY pd.id)
               FROM pagamentos_declarados pd WHERE pd.historico_id = h.id
           ), '[]'::json) AS pagamentos
    FROM historico_pedidos h
    WHERE h.mesa_id = $1 AND h.concluido_em IS NULL
    ORDER BY h.id
`;

export async function listOpenAccounts() {
    const result = await database.query(`
        SELECT m.id AS mesa_id, m.numero AS mesa_numero, m.status AS mesa_status,
               COALESCE(SUM(${OPEN_QTY}) FILTER (WHERE pi.status_preparo <> 'cancelado'), 0)::int AS itens,
               COUNT(pi.id) FILTER (WHERE pi.status_preparo NOT IN ('cancelado', 'entregue')
                   AND ${OPEN_QTY} > 0)::int AS itens_bloqueando_fechamento,
               COALESCE(SUM(pi.preco_unitario_snapshot * ${OPEN_QTY})
                   FILTER (WHERE pi.status_preparo = 'entregue'), 0)::numeric(12,2) AS total,
               COALESCE((
                   SELECT SUM(h.total) FROM historico_pedidos h
                   WHERE h.mesa_id = m.id AND h.concluido_em IS NULL
               ), 0)::numeric(12,2) AS total_pago_parcial
        FROM mesas m
        JOIN pedidos p ON p.mesa_id = m.id AND p.status = 'aberto'
        JOIN pedido_itens pi ON pi.pedido_id = p.id
        GROUP BY m.id, m.numero, m.status
        HAVING SUM(${OPEN_QTY}) FILTER (WHERE pi.status_preparo <> 'cancelado') > 0
        ORDER BY m.numero
    `);
    return result.rows.map((row) => ({
        ...row,
        total: Number(row.total),
        total_pago_parcial: Number(row.total_pago_parcial)
    }));
}

export async function getAccountDetail(mesaId, { includeWaiter }) {
    const mesaResult = await database.query("SELECT id, numero, status FROM mesas WHERE id = $1", [mesaId]);
    if (!mesaResult.rows[0]) throw httpError("Mesa não encontrada", 404);
    const result = await database.query(`
        SELECT p.id AS pedido_cabecalho_id, pi.id AS pedido_item_id,
               pi.comida_id, pi.produto_nome_snapshot AS produto,
               pi.quantidade AS quantidade_original,
               pi.quantidade_cancelada,
               ${PAID_QTY}::int AS quantidade_paga,
               ${OPEN_QTY} AS quantidade,
               pi.preco_unitario_snapshot AS preco_unitario,
               pi.preco_unitario_snapshot * ${OPEN_QTY} AS subtotal,
               pi.observacao, pi.status_preparo AS status, pi.criado_em,
               CASE WHEN $2::boolean THEN p.garcom_nickname END AS garcom_nickname
        FROM pedidos p JOIN pedido_itens pi ON pi.pedido_id = p.id
        WHERE p.mesa_id = $1 AND p.status = 'aberto'
          AND pi.status_preparo <> 'cancelado'
          AND ${OPEN_QTY} > 0
        ORDER BY p.criado_em, p.id, pi.id
    `, [mesaId, includeWaiter]);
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
    const openCents = items.reduce((sum, item) =>
        sum + parseCurrencyCents(item.preco_unitario, "Preço registrado", { allowZero: false }) * item.quantidade, 0);
    const partials = (await database.query(PENDING_PARTIALS_SQL, [mesaId])).rows.map((row) => ({
        ...row,
        subtotal: Number(row.subtotal),
        desconto: Number(row.desconto),
        taxa_servico: Number(row.taxa_servico),
        total: Number(row.total),
        itens: row.itens.map((item) => ({ ...item, subtotal: Number(item.subtotal) })),
        pagamentos: row.pagamentos.map((payment) => ({ ...payment, valor: Number(payment.valor) }))
    }));
    const paidSubtotalCents = partials.reduce((sum, row) => sum + Math.round(row.subtotal * 100), 0);
    const paidTotalCents = partials.reduce((sum, row) => sum + Math.round(row.total * 100), 0);
    return {
        mesa: mesaResult.rows[0],
        itens: items,
        subtotal_entregue: dueCents / 100,
        total: dueCents / 100,
        subtotal_aberto: openCents / 100,
        // Valor cheio da conta: o que já foi pago em partes + o que falta.
        consumo_total: (paidSubtotalCents + openCents) / 100,
        pagamentos_parciais: partials,
        total_pago_parcial: paidTotalCents / 100,
        taxa_servico_percentual: SERVICE_FEE_PERCENT,
        itens_bloqueando_fechamento: blockers,
        pode_fechar: blockers === 0
    };
}

function parseIsoDate(rawDate, label) {
    const parsed = typeof rawDate === "string" ? new Date(`${rawDate}T00:00:00.000Z`) : null;
    if (typeof rawDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        || Number.isNaN(parsed?.getTime())
        || parsed.toISOString().slice(0, 10) !== rawDate) {
        throw httpError(`Informe ${label} válida no formato AAAA-MM-DD`, 400);
    }
    return rawDate;
}

const REPORT_PERIODS = new Set(["dia", "dias", "semana", "mes", "tudo", "intervalo"]);
const MAX_REPORT_DAYS = 366;

/**
 * Define o intervalo de datas (inclusivo) do relatório:
 * - dia (padrão): um dia específico (`data`, ou hoje);
 * - dias: últimos `dias` dias até hoje (incluindo hoje);
 * - semana / mes: últimos 7 / 30 dias até hoje;
 * - tudo: todos os fechamentos do banco;
 * - intervalo: de `inicio` até `fim`.
 * `inicio`/`fim` nulos significam "sem limite".
 */
async function resolveReportRange(query = {}) {
    const period = query.periodo === undefined ? "dia" : String(query.periodo);
    if (!REPORT_PERIODS.has(period)) {
        throw httpError("Período inválido: use dia, dias, semana, mes, tudo ou intervalo", 400);
    }
    const today = (await database.query("SELECT CURRENT_DATE::text AS today")).rows[0].today;
    if (period === "dia") {
        const day = query.data === undefined || query.data === "" ? today : parseIsoDate(query.data, "uma data");
        return { period, start: day, end: day };
    }
    if (period === "tudo") return { period, start: null, end: null };
    if (period === "intervalo") {
        const start = parseIsoDate(query.inicio, "a data inicial");
        const end = parseIsoDate(query.fim, "a data final");
        if (start > end) throw httpError("A data inicial não pode ser posterior à data final", 400);
        return { period, start, end };
    }
    let days = period === "semana" ? 6 : 29;
    if (period === "dias") {
        const count = Number(query.dias);
        if (!Number.isInteger(count) || count < 1 || count > MAX_REPORT_DAYS) {
            throw httpError(`Informe de 1 a ${MAX_REPORT_DAYS} dias`, 400);
        }
        days = count - 1;
    }
    const start = (await database.query("SELECT (CURRENT_DATE - $1::int)::text AS start", [days])).rows[0].start;
    return { period, start, end: today };
}

export async function getCashReport(query, { includeWaiters }) {
    const { period, start, end } = await resolveReportRange(
        typeof query === "string" ? { data: query } : query ?? {}
    );
    // Só entram contas quitadas por completo; a data é a da quitação. Os pagamentos
    // parciais de uma mesma conta aparecem juntos, como um único fechamento.
    const dayFilter = "h.concluido_em IS NOT NULL "
        + "AND ($1::date IS NULL OR h.concluido_em >= $1::date) "
        + "AND ($2::date IS NULL OR h.concluido_em < $2::date + INTERVAL '1 day')";
    const params = [start, end];
    const [historyResult, cashResult, paymentTotals] = await Promise.all([
        database.query(`
            WITH contas AS (
                SELECT h.conta_id AS id, MAX(h.numero_mesa_snapshot) AS mesa_numero,
                       SUM(h.subtotal_bruto) AS subtotal, SUM(h.desconto) AS desconto,
                       SUM(h.taxa_servico) AS taxa_servico, SUM(h.total) AS total,
                       MAX(h.concluido_em) AS criado_em, COUNT(*)::int AS partes,
                       array_agg(h.id) AS historico_ids
                FROM historico_pedidos h
                WHERE ${dayFilter}
                GROUP BY h.conta_id
            )
            SELECT c.id, c.mesa_numero, c.subtotal, c.desconto, c.taxa_servico, c.total,
                   c.criado_em, c.partes,
                   COALESCE((
                       SELECT json_agg(json_build_object(
                           'forma_pagamento', pd.forma_pagamento,
                           'valor', pd.valor,
                           'valor_recebido', pd.valor_recebido,
                           'troco', pd.troco
                       ) ORDER BY pd.id)
                       FROM pagamentos_declarados pd
                       WHERE pd.historico_id = ANY(c.historico_ids)
                   ), '[]'::json) AS pagamentos,
                   COALESCE((
                       SELECT json_agg(DISTINCT p.garcom_nickname ORDER BY p.garcom_nickname)
                       FROM historico_itens hi
                       JOIN pedido_itens pi ON pi.id = hi.pedido_item_id
                       JOIN pedidos p ON p.id = pi.pedido_id
                       WHERE hi.historico_id = ANY(c.historico_ids)
                   ), '[]'::json) AS garcons
            FROM contas c
            ORDER BY c.criado_em DESC, c.id DESC
        `, params),
        database.query(`
            SELECT COALESCE(SUM(valor), 0)::numeric(12, 2) AS total_dinheiro
            FROM pagamentos_declarados pd
            JOIN historico_pedidos h ON h.id = pd.historico_id
            WHERE pd.forma_pagamento = 'dinheiro' AND ${dayFilter}
        `, params),
        database.query(`
            SELECT pd.forma_pagamento, COALESCE(SUM(pd.valor), 0)::numeric(12, 2) AS total
            FROM pagamentos_declarados pd
            JOIN historico_pedidos h ON h.id = pd.historico_id
            WHERE ${dayFilter}
            GROUP BY pd.forma_pagamento ORDER BY pd.forma_pagamento
        `, params)
    ]);
    const sumCents = (field) => historyResult.rows.reduce((sum, row) => sum + Math.round(Number(row[field]) * 100), 0) / 100;
    return {
        periodo: period,
        data: period === "dia" ? start : null,
        inicio: start,
        fim: end,
        quantidade_fechamentos: historyResult.rows.length,
        total_dinheiro: Number(cashResult.rows[0].total_dinheiro),
        total_geral: sumCents("total"),
        total_subtotal: sumCents("subtotal"),
        total_desconto: sumCents("desconto"),
        total_taxa_servico: sumCents("taxa_servico"),
        contas_com_taxa_servico: historyResult.rows.filter((row) => Number(row.taxa_servico) > 0).length,
        totais_por_forma: paymentTotals.rows.map((row) => ({
            forma_pagamento: row.forma_pagamento,
            total: Number(row.total)
        })),
        fechamentos: historyResult.rows.map((row) => ({
            ...row,
            subtotal: Number(row.subtotal),
            desconto: Number(row.desconto),
            taxa_servico: Number(row.taxa_servico),
            total: Number(row.total),
            pagamentos: row.pagamentos,
            garcons: includeWaiters ? row.garcons : []
        }))
    };
}

/** "Cobrar 10%": `true`/`false` (ausente = não cobra). */
function parseServiceFeeFlag(value) {
    if (value === undefined || value === null || value === false || value === "false") return false;
    if (value === true || value === "true") return true;
    throw httpError("taxa_servico deve ser verdadeiro ou falso", 400);
}

function normalizePayments(rawPayments) {
    if (!Array.isArray(rawPayments) || rawPayments.length > 10) throw httpError("Informe uma lista válida de pagamentos", 400);
    return rawPayments.map((entry, index) => {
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
}

/** Valida a seleção de itens/quantidades do corpo do fechamento. `itemIds === null` = conta inteira. */
function parseSelection(requestedItemIds, requestedQuantities) {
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
    return { itemIds, quantitiesByItem };
}

/**
 * Fecha a conta (inteira ou parcial) de forma atômica e idempotente.
 * Retorna `{ status, body }` com 201 para um novo fechamento e 200 para repetição
 * ou quando não havia nada a cobrar.
 */
export async function closeAccount({ body, idempotencyKey: rawKey }) {
    const mesaId = parsePositiveInteger(body?.mesa_id, "mesa_id");
    const discountCents = parseCurrencyCents(body?.desconto ?? 0, "Desconto");
    const chargeServiceFee = parseServiceFeeFlag(body?.taxa_servico);
    const payments = normalizePayments(body?.pagamentos);
    const { itemIds, quantitiesByItem } = parseSelection(body?.item_ids, body?.item_quantities);
    const idempotencyKey = requireIdempotencyKey(rawKey);

    const closeIdentity = {
        mesa_id: mesaId, desconto_centavos: discountCents, taxa_servico: chargeServiceFee, pagamentos: payments
    };
    if (itemIds) closeIdentity.item_ids = itemIds;
    if (quantitiesByItem.size) closeIdentity.item_quantities = [...quantitiesByItem.entries()];
    const fingerprint = createHash("sha256").update(JSON.stringify(closeIdentity)).digest("hex");

    return withTransaction("fechamento de conta", async (client) => {
        const previous = await reserveIdempotencyKey(client, "caixa_fechamentos", idempotencyKey, fingerprint,
            "Idempotency-Key já usada para outro fechamento", "Fechamento ainda em processamento");
        if (previous) return { status: 200, body: { ...previous, replayed: true } };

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
                   ${PAID_QTY}::int AS quantidade_paga,
                   ${OPEN_QTY}::int AS quantidade_restante
            FROM pedido_itens pi JOIN pedidos p ON p.id = pi.pedido_id
            WHERE p.id = ANY($1::bigint[])
              AND pi.status_preparo <> 'cancelado'
              AND ${OPEN_QTY} > 0
              AND ($2::bigint[] IS NULL OR pi.id = ANY($2::bigint[]))
            ORDER BY p.id, pi.id
            FOR UPDATE OF p, pi
        `, [orderIds, itemIds]);
        if (itemIds && itemResult.rows.length !== itemIds.length) {
            throw httpError("Um ou mais itens selecionados não pertencem à conta aberta", 409);
        }
        const toClose = itemResult.rows.map((item) => {
            const closeQuantity = quantitiesByItem.get(Number(item.id)) ?? Number(item.quantidade_restante);
            if (closeQuantity > Number(item.quantidade_restante)) {
                throw httpError(`A quantidade selecionada do item ${item.id} excede as unidades pendentes`, 409);
            }
            return { ...item, quantidade_fechamento: closeQuantity };
        });

        if (!toClose.length) {
            if (itemIds) throw httpError("Selecione ao menos um item ainda aberto para fechar", 409);
            const finalizedOrders = [];
            for (const orderId of orderIds) {
                finalizedOrders.push(await finalizeOrderIfNoOpenItems(client, orderId));
            }
            await setMesaStatusFromOpenOrders(client, mesaId);
            const previouslyPaid = finalizedOrders.includes("fechado");
            const resultBody = {
                message: previouslyPaid
                    ? "Conta finalizada; nenhuma nova cobrança foi registrada"
                    : "Todos os itens foram cancelados; nenhuma cobrança foi registrada",
                closed: previouslyPaid,
                mesa_id: mesaId,
                replayed: false
            };
            await storeIdempotentResponse(client, "caixa_fechamentos", idempotencyKey, resultBody);
            return { status: 200, body: resultBody };
        }
        if (toClose.some((item) => item.status_preparo !== "entregue")) {
            throw httpError("Não é possível fechar: todos os itens selecionados devem estar entregues", 409);
        }

        const unitCents = (item) => parseCurrencyCents(String(item.preco_unitario_snapshot), "Preço registrado", { allowZero: false });
        const subtotalCents = toClose.reduce((sum, item) => sum + unitCents(item) * item.quantidade_fechamento, 0);
        if (discountCents > subtotalCents) throw httpError("O desconto não pode exceder o subtotal", 400);
        const feeCents = chargeServiceFee ? serviceFeeCents(subtotalCents - discountCents) : 0;
        const totalCents = subtotalCents - discountCents + feeCents;
        const paidCents = payments.reduce((sum, payment) => sum + payment.valor_centavos, 0);
        if ((totalCents > 0 && payments.length === 0) || paidCents !== totalCents) {
            throw httpError("A soma dos pagamentos deve ser exatamente igual ao total devido", 400);
        }

        const history = (await client.query(`
            INSERT INTO historico_pedidos (mesa_id, numero_mesa_snapshot, subtotal_bruto, desconto, taxa_servico, total)
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING *
        `, [mesaId, mesa.numero, formatMoney(subtotalCents), formatMoney(discountCents), formatMoney(feeCents),
            formatMoney(totalCents)])).rows[0];
        for (const item of toClose) {
            const cents = unitCents(item);
            await client.query(`
                INSERT INTO historico_itens
                    (historico_id, pedido_item_id, produto_nome, quantidade, preco_unitario, subtotal, observacao)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
            `, [history.id, item.id, item.produto_nome_snapshot, item.quantidade_fechamento,
                formatMoney(cents), formatMoney(cents * item.quantidade_fechamento), item.observacao]);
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
                    AND ${OPEN_QTY} > 0
              )
        `, [history.id, orderIds]);
        await setMesaStatusFromOpenOrders(client, mesaId);
        const hasRemainingItems = await hasOpenItems(client, mesaId);
        const resultBody = {
            message: hasRemainingItems
                ? "Pagamento parcial registrado; a conta continua aberta e só entra no relatório quando for quitada"
                : "Conta fechada com sucesso",
            closed: !hasRemainingItems,
            historico: history,
            subtotal: subtotalCents / 100,
            desconto: discountCents / 100,
            taxa_servico: feeCents / 100,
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
        await storeIdempotentResponse(client, "caixa_fechamentos", idempotencyKey, resultBody);
        return { status: 201, body: resultBody };
    });
}
