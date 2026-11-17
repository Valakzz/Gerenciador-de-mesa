import { createHash } from "node:crypto";
import { database } from "../config/database.js";
import { httpError } from "../lib/errors.js";
import { withTransaction } from "../lib/transaction.js";
import { normalizeText, parseStockQuantity, requireIdempotencyKey } from "../lib/validators.js";

const STOCK_COLUMNS = `
    id, nome, quantidade, unidade_medida, categoria, descricao,
    quantidade_minima, ativo, criado_em, atualizado_em,
    (ativo AND quantidade <= quantidade_minima) AS estoque_baixo
`;
const MOVEMENT_TYPES = new Set(["entrada", "saida", "ajuste"]);

function rethrowDuplicateName(error) {
    if (error.code === "23505") throw httpError("Já existe um item ativo com esse nome", 409);
    throw error;
}

function readItemFields(body) {
    return {
        nome: normalizeText(body?.nome, "Nome", { required: true }),
        unidade: normalizeText(body?.unidade_medida, "Unidade de medida", { required: true, max: 40 }),
        minimo: parseStockQuantity(body?.quantidade_minima ?? 0, "Quantidade mínima", { allowZero: true }),
        categoria: normalizeText(body?.categoria, "Categoria", { max: 80 }),
        descricao: normalizeText(body?.descricao, "Descrição", { max: 500 })
    };
}

export async function listStock({ search, includeInactive }) {
    const term = normalizeText(search, "Pesquisa", { max: 120 });
    const result = await database.query(`
        SELECT ${STOCK_COLUMNS}
        FROM itens_estoque
        WHERE ($1::boolean OR ativo = TRUE)
          AND ($2::text IS NULL OR nome ILIKE '%' || $2 || '%')
        ORDER BY ativo DESC, lower(nome), id
    `, [includeInactive, term]);
    return result.rows;
}

export async function createStockItem(body) {
    const fields = readItemFields(body);
    const amount = parseStockQuantity(body?.quantidade ?? 0, "Quantidade", { allowZero: true });
    try {
        const result = await database.query(`
            INSERT INTO itens_estoque (nome, quantidade, unidade_medida, categoria, descricao, quantidade_minima)
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING ${STOCK_COLUMNS}
        `, [fields.nome, amount, fields.unidade, fields.categoria, fields.descricao, fields.minimo]);
        return result.rows[0];
    } catch (error) {
        return rethrowDuplicateName(error);
    }
}

export async function updateStockItem(id, body) {
    const fields = readItemFields(body);
    let result;
    try {
        result = await database.query(`
            UPDATE itens_estoque
            SET nome = $2, unidade_medida = $3, categoria = $4, descricao = $5,
                quantidade_minima = $6, atualizado_em = CURRENT_TIMESTAMP
            WHERE id = $1 AND ativo = TRUE
            RETURNING ${STOCK_COLUMNS}
        `, [id, fields.nome, fields.unidade, fields.categoria, fields.descricao, fields.minimo]);
    } catch (error) {
        rethrowDuplicateName(error);
    }
    if (!result.rows[0]) throw httpError("Item ativo de estoque não encontrado", 404);
    return result.rows[0];
}

/**
 * Registra entrada, saída ou ajuste de saldo de forma idempotente.
 * Retorna `{ status, body }`: 201 para nova movimentação, 200 para repetição ou ajuste sem diferença.
 */
export async function moveStock(id, body, rawKey) {
    const type = String(body?.tipo || "").trim().toLowerCase();
    if (!MOVEMENT_TYPES.has(type)) throw httpError("Tipo de movimentação inválido", 400);
    const key = requireIdempotencyKey(rawKey);
    const amount = parseStockQuantity(type === "ajuste" ? body?.saldo_novo : body?.quantidade,
        type === "ajuste" ? "Novo saldo" : "Quantidade", { allowZero: type === "ajuste" });
    const fingerprint = createHash("sha256").update(JSON.stringify({ id, type, amount })).digest("hex");

    return withTransaction("movimentação de estoque", async (client) => {
        const itemResult = await client.query(
            "SELECT id, quantidade FROM itens_estoque WHERE id = $1 AND ativo = TRUE FOR UPDATE",
            [id]
        );
        if (!itemResult.rows[0]) throw httpError("Item ativo de estoque não encontrado", 404);
        const previousMovement = await client.query(
            "SELECT item_estoque_id, tipo, quantidade, saldo_novo, solicitacao_fingerprint FROM movimentacoes_estoque WHERE chave = $1",
            [key]
        );
        if (previousMovement.rows[0]) {
            const previous = previousMovement.rows[0];
            if (Number(previous.item_estoque_id) !== id || previous.tipo !== type
                || previous.solicitacao_fingerprint !== fingerprint) {
                throw httpError("Idempotency-Key já utilizada em outra movimentação", 409);
            }
            return { status: 200, body: { ...previous, replayed: true } };
        }
        const before = Number(itemResult.rows[0].quantidade);
        const after = type === "entrada" ? before + amount
            : type === "saida" ? before - amount : amount;
        if (after < 0) throw httpError("A saída excede a quantidade disponível", 409);
        const movementAmount = type === "ajuste" ? Math.abs(after - before) : amount;
        if (movementAmount === 0) {
            return { status: 200, body: { id, tipo: type, saldo_anterior: before, saldo_novo: after, replayed: false } };
        }
        const inserted = await client.query(`
            INSERT INTO movimentacoes_estoque
                (item_estoque_id, tipo, quantidade, saldo_anterior, saldo_novo, usuario, chave, solicitacao_fingerprint)
            VALUES ($1, $2, $3, $4, $5, 'admin', $6, $7)
            ON CONFLICT (chave) DO NOTHING
            RETURNING id, item_estoque_id, tipo, quantidade, saldo_anterior, saldo_novo, criado_em
        `, [id, type, movementAmount, before, after, key, fingerprint]);
        if (!inserted.rows[0]) throw httpError("Esta movimentação já foi registrada", 409);
        await client.query(
            "UPDATE itens_estoque SET quantidade = $2, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1",
            [id, after]
        );
        return { status: 201, body: inserted.rows[0] };
    });
}

export async function listStockMovements(id) {
    const result = await database.query(`
        SELECT id, item_estoque_id, tipo, quantidade, saldo_anterior, saldo_novo, usuario, criado_em
        FROM movimentacoes_estoque
        WHERE item_estoque_id = $1
        ORDER BY id DESC LIMIT 100
    `, [id]);
    return result.rows;
}

export async function deactivateStockItem(id) {
    const result = await database.query(`
        UPDATE itens_estoque SET ativo = FALSE, atualizado_em = CURRENT_TIMESTAMP
        WHERE id = $1 AND ativo = TRUE RETURNING id
    `, [id]);
    if (!result.rows[0]) throw httpError("Item ativo de estoque não encontrado", 404);
    return { message: "Item inativado", id };
}
