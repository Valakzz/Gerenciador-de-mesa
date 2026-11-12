import { database } from "../config/database.js";
import { createHash } from "node:crypto";

function httpError(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function respondError(response, error, message) {
    const status = error.status || 500;
    if (status === 500) console.error(message, error);
    return response.status(status).json({ error: status === 500 ? message : error.message });
}

function positiveId(value) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) throw httpError("Identificador inválido", 400);
    return id;
}

function normalizeText(value, field, { required = false, max = 120 } = {}) {
    if (value === undefined || value === null) {
        if (required) throw httpError(`${field} é obrigatório`, 400);
        return null;
    }
    if (typeof value !== "string") throw httpError(`${field} deve ser texto`, 400);
    const normalized = value.trim();
    if (required && !normalized) throw httpError(`${field} é obrigatório`, 400);
    if (normalized.length > max) throw httpError(`${field} não pode exceder ${max} caracteres`, 400);
    return normalized || null;
}

function quantity(value, field, { allowZero = false } = {}) {
    const number = typeof value === "string" && value.trim() ? Number(value) : value;
    const decimalRepresentation = typeof number === "number" && Number.isFinite(number)
        ? number.toString().toLowerCase()
        : "";
    const [coefficient, exponentText = "0"] = decimalRepresentation.split("e");
    const decimalPlaces = (coefficient.split(".")[1]?.length || 0) - Number(exponentText);
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0
        || number >= 100000000000 || (!allowZero && number === 0) || decimalPlaces > 3) {
        throw httpError(`${field} deve ser uma quantidade válida com até três casas decimais`, 400);
    }
    return Math.round(number * 1000) / 1000;
}

const stockColumns = `
    id, nome, quantidade, unidade_medida, categoria, descricao,
    quantidade_minima, ativo, criado_em, atualizado_em,
    (ativo AND quantidade <= quantidade_minima) AS estoque_baixo
`;

export async function listarEstoque(request, response) {
    try {
        const search = normalizeText(request.query.q, "Pesquisa", { max: 120 });
        const result = await database.query(`
            SELECT ${stockColumns}
            FROM itens_estoque
            WHERE ($1::boolean OR ativo = TRUE)
              AND ($2::text IS NULL OR nome ILIKE '%' || $2 || '%')
            ORDER BY ativo DESC, lower(nome), id
        `, [request.query.inativos === "true", search]);
        return response.status(200).json(result.rows);
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar o estoque");
    }
}

export async function criarItemEstoque(request, response) {
    try {
        const nome = normalizeText(request.body?.nome, "Nome", { required: true });
        const unidade = normalizeText(request.body?.unidade_medida, "Unidade de medida", { required: true, max: 40 });
        const amount = quantity(request.body?.quantidade ?? 0, "Quantidade", { allowZero: true });
        const minimum = quantity(request.body?.quantidade_minima ?? 0, "Quantidade mínima", { allowZero: true });
        const categoria = normalizeText(request.body?.categoria, "Categoria", { max: 80 });
        const descricao = normalizeText(request.body?.descricao, "Descrição", { max: 500 });
        const result = await database.query(`
            INSERT INTO itens_estoque (nome, quantidade, unidade_medida, categoria, descricao, quantidade_minima)
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING ${stockColumns}
        `, [nome, amount, unidade, categoria, descricao, minimum]);
        return response.status(201).json(result.rows[0]);
    } catch (error) {
        if (error.code === "23505") return response.status(409).json({ error: "Já existe um item ativo com esse nome" });
        return respondError(response, error, "Não foi possível cadastrar o item de estoque");
    }
}

export async function atualizarItemEstoque(request, response) {
    try {
        const id = positiveId(request.params.id);
        const nome = normalizeText(request.body?.nome, "Nome", { required: true });
        const unidade = normalizeText(request.body?.unidade_medida, "Unidade de medida", { required: true, max: 40 });
        const minimum = quantity(request.body?.quantidade_minima ?? 0, "Quantidade mínima", { allowZero: true });
        const categoria = normalizeText(request.body?.categoria, "Categoria", { max: 80 });
        const descricao = normalizeText(request.body?.descricao, "Descrição", { max: 500 });
        const result = await database.query(`
            UPDATE itens_estoque
            SET nome = $2, unidade_medida = $3, categoria = $4, descricao = $5,
                quantidade_minima = $6, atualizado_em = CURRENT_TIMESTAMP
            WHERE id = $1 AND ativo = TRUE
            RETURNING ${stockColumns}
        `, [id, nome, unidade, categoria, descricao, minimum]);
        if (!result.rows[0]) throw httpError("Item ativo de estoque não encontrado", 404);
        return response.status(200).json(result.rows[0]);
    } catch (error) {
        if (error.code === "23505") return response.status(409).json({ error: "Já existe um item ativo com esse nome" });
        return respondError(response, error, "Não foi possível atualizar o item de estoque");
    }
}

export async function movimentarEstoque(request, response) {
    const client = await database.connect();
    let transactionStarted = false;
    try {
        const id = positiveId(request.params.id);
        const type = String(request.body?.tipo || "").trim().toLowerCase();
        if (!["entrada", "saida", "ajuste"].includes(type)) throw httpError("Tipo de movimentação inválido", 400);
        const key = String(request.get("Idempotency-Key") || "").trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
            throw httpError("Idempotency-Key UUID é obrigatório", 400);
        }
        const amount = quantity(type === "ajuste" ? request.body?.saldo_novo : request.body?.quantidade,
            type === "ajuste" ? "Novo saldo" : "Quantidade", { allowZero: type === "ajuste" });
        const fingerprint = createHash("sha256").update(JSON.stringify({ id, type, amount })).digest("hex");
        await client.query("BEGIN");
        transactionStarted = true;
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
            await client.query("COMMIT");
            transactionStarted = false;
            return response.status(200).json({ ...previous, replayed: true });
        }
        const before = Number(itemResult.rows[0].quantidade);
        const after = type === "entrada" ? before + amount
            : type === "saida" ? before - amount : amount;
        if (after < 0) throw httpError("A saída excede a quantidade disponível", 409);
        const movementAmount = type === "ajuste" ? Math.abs(after - before) : amount;
        if (movementAmount === 0) {
            await client.query("COMMIT");
            transactionStarted = false;
            return response.status(200).json({ id, tipo: type, saldo_anterior: before, saldo_novo: after, replayed: false });
        }
        const inserted = await client.query(`
            INSERT INTO movimentacoes_estoque
                (item_estoque_id, tipo, quantidade, saldo_anterior, saldo_novo, usuario, chave, solicitacao_fingerprint)
            VALUES ($1, $2, $3, $4, $5, 'admin', $6, $7)
            ON CONFLICT (chave) DO NOTHING
            RETURNING id, item_estoque_id, tipo, quantidade, saldo_anterior, saldo_novo, criado_em
        `, [id, type, movementAmount, before, after, key, fingerprint]);
        if (!inserted.rows[0]) throw httpError("Esta movimentação já foi registrada", 409);
        await client.query(`
            UPDATE itens_estoque SET quantidade = $2, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1
        `, [id, after]);
        await client.query("COMMIT");
        transactionStarted = false;
        return response.status(201).json(inserted.rows[0]);
    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK").catch((rollbackError) =>
                console.error("Falha ao desfazer movimentação de estoque:", rollbackError.message));
        }
        return respondError(response, error, "Não foi possível registrar a movimentação de estoque");
    } finally {
        client.release();
    }
}

export async function listarMovimentacoesEstoque(request, response) {
    try {
        const id = positiveId(request.params.id);
        const result = await database.query(`
            SELECT id, item_estoque_id, tipo, quantidade, saldo_anterior, saldo_novo, usuario, criado_em
            FROM movimentacoes_estoque
            WHERE item_estoque_id = $1
            ORDER BY id DESC LIMIT 100
        `, [id]);
        return response.status(200).json(result.rows);
    } catch (error) {
        return respondError(response, error, "Não foi possível carregar o histórico do estoque");
    }
}

export async function inativarItemEstoque(request, response) {
    try {
        const id = positiveId(request.params.id);
        const result = await database.query(`
            UPDATE itens_estoque SET ativo = FALSE, atualizado_em = CURRENT_TIMESTAMP
            WHERE id = $1 AND ativo = TRUE RETURNING id
        `, [id]);
        if (!result.rows[0]) throw httpError("Item ativo de estoque não encontrado", 404);
        return response.status(200).json({ message: "Item inativado", id });
    } catch (error) {
        return respondError(response, error, "Não foi possível inativar o item de estoque");
    }
}
