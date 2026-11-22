import { createHash } from "node:crypto";
import { database } from "../config/database.js";
import { httpError } from "../lib/errors.js";
import { withTransaction } from "../lib/transaction.js";
import { detectImageType, MAX_PHOTO_BYTES, removeUploadedFile, saveProductPhoto } from "../lib/uploads.js";
import {
    formatMoney, normalizeText, parseCurrencyCents, parsePositiveInteger, parseStockQuantity, requireIdempotencyKey
} from "../lib/validators.js";

// Itens de estoque com os dados do produto do cardápio (quando vinculado).
const STOCK_SELECT = `
    SELECT ie.id, COALESCE(c.nome, ie.nome) AS nome, ie.quantidade, ie.unidade_medida,
           COALESCE(cat.nome, ie.categoria) AS categoria, COALESCE(c.descricao, ie.descricao) AS descricao,
           ie.quantidade_minima, ie.ativo, ie.criado_em, ie.atualizado_em,
           (ie.ativo AND ie.quantidade_minima > 0 AND ie.quantidade <= ie.quantidade_minima) AS estoque_baixo,
           ie.comida_id, (ie.comida_id IS NOT NULL) AS no_cardapio, ie.controla_estoque,
           c.preco, c.categoria_id, c.foto_url, cat.icone AS categoria_icone,
           CASE WHEN ie.comida_id IS NULL THEN NULL
                ELSE NOT COALESCE(c.entrega_direta, cat.entrega_direta, FALSE) END AS tem_preparo
    FROM itens_estoque ie
    LEFT JOIN comidas c ON c.id = ie.comida_id
    LEFT JOIN categorias cat ON cat.id = c.categoria_id
`;
const MOVEMENT_TYPES = new Set(["entrada", "saida", "ajuste"]);

function rethrowDuplicateName(error) {
    if (error.code === "23505") throw httpError("Já existe um item ativo com esse nome", 409);
    throw error;
}

function readItemFields(body) {
    return {
        nome: normalizeText(body?.nome, "Nome", { required: true }),
        unidade: normalizeText(body?.unidade_medida ?? "unidade", "Unidade de medida", { required: true, max: 40 }),
        minimo: parseStockQuantity(body?.quantidade_minima ?? 0, "Quantidade mínima", { allowZero: true }),
        categoria: normalizeText(body?.categoria, "Categoria", { max: 80 }),
        descricao: normalizeText(body?.descricao, "Descrição", { max: 500 })
    };
}

function readStockControl(body, fallback) {
    if (body?.controla_estoque === undefined) return fallback;
    if (typeof body.controla_estoque !== "boolean") throw httpError("controla_estoque deve ser verdadeiro ou falso", 400);
    return body.controla_estoque;
}

/** Dados do produto do cardápio: preço, categoria e se tem preparo (vai para a cozinha). */
async function readProductFields(client, body) {
    const priceCents = parseCurrencyCents(body?.preco, "Preço", { allowZero: false });
    const categoryId = parsePositiveInteger(body?.categoria_id, "Categoria");
    if (typeof body?.tem_preparo !== "boolean") {
        throw httpError("Informe se o produto tem preparo (vai para a cozinha)", 400);
    }
    const category = await client.query("SELECT id, nome FROM categorias WHERE id = $1 AND ativa = TRUE", [categoryId]);
    if (!category.rows[0]) throw httpError("Categoria não encontrada", 400);
    return { price: formatMoney(priceCents), categoryId, categoryName: category.rows[0].nome, hasPreparation: body.tem_preparo };
}

async function selectStockItem(client, id) {
    const result = await client.query(`${STOCK_SELECT} WHERE ie.id = $1`, [id]);
    return result.rows[0];
}

/** Cria o registro de estoque dos produtos ativos do cardápio que ainda não têm um. */
async function ensureProductStockRows(client = database) {
    await client.query(`
        INSERT INTO itens_estoque (nome, quantidade, unidade_medida, categoria, descricao, quantidade_minima, comida_id)
        SELECT c.nome, 0, 'unidade', cat.nome, c.descricao, 0, c.id
        FROM comidas c
        LEFT JOIN categorias cat ON cat.id = c.categoria_id
        WHERE c.ativa = TRUE
          AND NOT EXISTS (SELECT 1 FROM itens_estoque ie WHERE ie.comida_id = c.id AND ie.ativo = TRUE)
        ON CONFLICT DO NOTHING
    `);
}

export async function listStock({ search, includeInactive }) {
    const term = normalizeText(search, "Pesquisa", { max: 120 });
    await ensureProductStockRows();
    const result = await database.query(`
        ${STOCK_SELECT}
        WHERE ($1::boolean OR (ie.ativo = TRUE AND (ie.comida_id IS NULL OR c.ativa = TRUE)))
          AND ($2::text IS NULL OR COALESCE(c.nome, ie.nome) ILIKE '%' || $2 || '%')
        ORDER BY ie.ativo DESC, (ie.comida_id IS NULL), cat.ordem NULLS LAST, cat.id,
                 lower(COALESCE(c.nome, ie.nome)), ie.id
    `, [includeInactive, term]);
    return result.rows;
}

/**
 * Cadastra um item. Com `no_cardapio: true` cria também o produto do cardápio
 * (preço, categoria e preparo); sem isso, é um insumo só de estoque.
 */
export async function createStockItem(body) {
    const fields = readItemFields(body);
    const amount = parseStockQuantity(body?.quantidade ?? 0, "Quantidade", { allowZero: true });
    try {
        return await withTransaction("cadastro de item de estoque", async (client) => {
            let foodId = null;
            let categoryName = fields.categoria;
            if (body?.no_cardapio === true) {
                const product = await readProductFields(client, body);
                categoryName = product.categoryName;
                foodId = (await client.query(`
                    INSERT INTO comidas (categoria_id, nome, descricao, preco, ativa, entrega_direta)
                    VALUES ($1, $2, $3, $4, TRUE, $5) RETURNING id
                `, [product.categoryId, fields.nome, fields.descricao, product.price, !product.hasPreparation])).rows[0].id;
            }
            // Produtos controlam estoque por padrão; insumos não participam de pedidos.
            const controlsStock = foodId ? readStockControl(body, true) : false;
            const inserted = await client.query(`
                INSERT INTO itens_estoque
                    (nome, quantidade, unidade_medida, categoria, descricao, quantidade_minima, comida_id, controla_estoque)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id
            `, [fields.nome, amount, fields.unidade, categoryName, fields.descricao, fields.minimo, foodId, controlsStock]);
            return selectStockItem(client, inserted.rows[0].id);
        });
    } catch (error) {
        return rethrowDuplicateName(error);
    }
}

export async function updateStockItem(id, body) {
    const fields = readItemFields(body);
    try {
        return await withTransaction("atualização de item de estoque", async (client) => {
            const current = await client.query(
                "SELECT id, comida_id FROM itens_estoque WHERE id = $1 AND ativo = TRUE FOR UPDATE", [id]);
            if (!current.rows[0]) throw httpError("Item ativo de estoque não encontrado", 404);
            const foodId = current.rows[0].comida_id;
            let categoryName = fields.categoria;
            if (foodId) {
                const product = await readProductFields(client, body);
                categoryName = product.categoryName;
                await client.query(`
                    UPDATE comidas
                    SET nome = $2, descricao = $3, preco = $4, categoria_id = $5, entrega_direta = $6
                    WHERE id = $1
                `, [foodId, fields.nome, fields.descricao, product.price, product.categoryId, !product.hasPreparation]);
            }
            await client.query(`
                UPDATE itens_estoque
                SET nome = $2, unidade_medida = $3, categoria = $4, descricao = $5,
                    quantidade_minima = $6, controla_estoque = COALESCE($7, controla_estoque),
                    atualizado_em = CURRENT_TIMESTAMP
                WHERE id = $1
            `, [id, fields.nome, fields.unidade, categoryName, fields.descricao, fields.minimo,
                foodId ? readStockControl(body, null) : null]);
            return selectStockItem(client, id);
        });
    } catch (error) {
        return rethrowDuplicateName(error);
    }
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

/** Inativa o item; se for produto do cardápio, ele também sai do cardápio. */
export async function deactivateStockItem(id) {
    return withTransaction("inativação de item de estoque", async (client) => {
        const result = await client.query(`
            UPDATE itens_estoque SET ativo = FALSE, atualizado_em = CURRENT_TIMESTAMP
            WHERE id = $1 AND ativo = TRUE RETURNING id, comida_id
        `, [id]);
        if (!result.rows[0]) throw httpError("Item ativo de estoque não encontrado", 404);
        if (result.rows[0].comida_id) {
            await client.query("UPDATE comidas SET ativa = FALSE WHERE id = $1", [result.rows[0].comida_id]);
        }
        return { message: result.rows[0].comida_id ? "Produto removido do cardápio e do estoque" : "Item inativado", id };
    });
}

function formatQuantity(value) {
    return Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

/**
 * Desconta (delta negativo) ou devolve (delta positivo) o saldo dos produtos que
 * controlam estoque, dentro da transação do pedido. Produtos sem controle são ignorados.
 * Recusa com 409 quando o saldo não é suficiente.
 * @param {import("pg").PoolClient} client
 * @param {Map<number, number>} changes comida_id -> delta
 * @param {string} reason texto gravado como "usuário" da movimentação
 */
export async function applyOrderStockChanges(client, changes, reason) {
    const foodIds = [...changes.keys()].filter((id) => changes.get(id) !== 0).sort((a, b) => a - b);
    if (!foodIds.length) return;
    const rows = await client.query(`
        SELECT ie.id, ie.comida_id, ie.quantidade, c.nome
        FROM itens_estoque ie
        JOIN comidas c ON c.id = ie.comida_id
        WHERE ie.comida_id = ANY($1::bigint[]) AND ie.ativo = TRUE AND ie.controla_estoque = TRUE
        ORDER BY ie.comida_id
        FOR UPDATE OF ie
    `, [foodIds]);
    for (const row of rows.rows) {
        const delta = changes.get(Number(row.comida_id));
        const before = Number(row.quantidade);
        const after = Math.round((before + delta) * 1000) / 1000;
        if (after < 0) {
            throw httpError(before >= 1
                ? `Estoque insuficiente de ${row.nome}: restam ${formatQuantity(before)}`
                : `${row.nome} está indisponível (sem estoque)`, 409);
        }
        const fingerprint = createHash("sha256")
            .update(JSON.stringify({ item: row.id, delta, before, reason, at: Date.now(), nonce: Math.random() }))
            .digest("hex");
        await client.query(`
            INSERT INTO movimentacoes_estoque
                (item_estoque_id, tipo, quantidade, saldo_anterior, saldo_novo, usuario, chave, solicitacao_fingerprint)
            VALUES ($1, $2, $3, $4, $5, $6, NULL, $7)
        `, [row.id, delta < 0 ? "saida" : "entrada", Math.abs(delta), before, after, reason.slice(0, 120), fingerprint]);
        await client.query(
            "UPDATE itens_estoque SET quantidade = $2, atualizado_em = CURRENT_TIMESTAMP WHERE id = $1",
            [row.id, after]
        );
    }
}

/** Troca a foto do produto vinculado ao item de estoque. */
export async function setProductPhoto(id, buffer) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw httpError("Envie uma imagem JPG, PNG ou WEBP", 400);
    if (buffer.length > MAX_PHOTO_BYTES) throw httpError("A foto deve ter no máximo 5 MB", 413);
    const extension = detectImageType(buffer);
    if (!extension) throw httpError("Formato de imagem não suportado (use JPG, PNG ou WEBP)", 415);
    const item = await database.query(
        "SELECT ie.comida_id, c.foto_url FROM itens_estoque ie JOIN comidas c ON c.id = ie.comida_id WHERE ie.id = $1 AND ie.ativo = TRUE",
        [id]
    );
    if (!item.rows[0]) throw httpError("Produto do cardápio não encontrado", 404);
    const url = await saveProductPhoto(item.rows[0].comida_id, buffer, extension);
    await database.query("UPDATE comidas SET foto_url = $2 WHERE id = $1", [item.rows[0].comida_id, url]);
    await removeUploadedFile(item.rows[0].foto_url);
    return selectStockItem(database, id);
}

export async function removeProductPhoto(id) {
    const item = await database.query(
        "SELECT ie.comida_id, c.foto_url FROM itens_estoque ie JOIN comidas c ON c.id = ie.comida_id WHERE ie.id = $1 AND ie.ativo = TRUE",
        [id]
    );
    if (!item.rows[0]) throw httpError("Produto do cardápio não encontrado", 404);
    await database.query("UPDATE comidas SET foto_url = NULL WHERE id = $1", [item.rows[0].comida_id]);
    await removeUploadedFile(item.rows[0].foto_url);
    return selectStockItem(database, id);
}
