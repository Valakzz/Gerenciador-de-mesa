import { database } from "../config/database.js";
import { httpError } from "../lib/errors.js";
import { normalizeText } from "../lib/validators.js";

/**
 * Produtos ativos do cardápio. `disponivel` é falso quando o produto controla estoque
 * e não tem ao menos 1 unidade; `estoque_disponivel` traz o saldo (ou null sem controle).
 */
export async function listFood() {
    const result = await database.query(`
        SELECT c.*,
               (ie.id IS NOT NULL) AS controla_estoque,
               ie.quantidade AS estoque_disponivel,
               (ie.id IS NULL OR ie.quantidade >= 1) AS disponivel
        FROM comidas c
        LEFT JOIN itens_estoque ie ON ie.comida_id = c.id AND ie.ativo = TRUE AND ie.controla_estoque = TRUE
        WHERE c.ativa = TRUE
        ORDER BY c.id
    `);
    return result.rows.map((row) => ({
        ...row,
        estoque_disponivel: row.estoque_disponivel === null ? null : Number(row.estoque_disponivel)
    }));
}

export async function getFood(id) {
    const result = await database.query("SELECT * FROM comidas WHERE id = $1 AND ativa = TRUE", [id]);
    if (!result.rows[0]) throw httpError("Produto não encontrado", 404);
    return result.rows[0];
}

export async function listCategories() {
    const result = await database.query("SELECT * FROM categorias WHERE ativa = TRUE ORDER BY ordem, id");
    return result.rows;
}

/**
 * Cria uma categoria do cardápio. `tem_preparo` define o padrão dos produtos dela
 * (cada produto pode mudar isso no estoque).
 */
export async function createCategory(body) {
    const name = normalizeText(body?.nome, "Nome da categoria", { required: true, max: 80 });
    const icon = normalizeText(body?.icone, "Ícone", { max: 16 });
    if (body?.tem_preparo !== undefined && typeof body.tem_preparo !== "boolean") {
        throw httpError("tem_preparo deve ser verdadeiro ou falso", 400);
    }
    const existing = await database.query(
        "SELECT id FROM categorias WHERE ativa = TRUE AND lower(nome) = lower($1)", [name]);
    if (existing.rows[0]) throw httpError("Já existe uma categoria com esse nome", 409);
    const result = await database.query(`
        INSERT INTO categorias (nome, icone, ordem, entrega_direta)
        VALUES ($1, $2, (SELECT COALESCE(MAX(ordem), 0) + 1 FROM categorias), $3)
        RETURNING *
    `, [name, icon, body?.tem_preparo === false]);
    return result.rows[0];
}

/** Cardápio público (sem autenticação): só o que o cliente precisa ver. */
export async function getPublicMenu() {
    const result = await database.query(`
        SELECT cat.id AS categoria_id, cat.nome AS categoria_nome, cat.icone AS categoria_icone,
               c.id, c.nome, c.descricao, c.preco, c.foto_url,
               (ie.id IS NULL OR ie.quantidade >= 1) AS disponivel
        FROM comidas c
        LEFT JOIN itens_estoque ie ON ie.comida_id = c.id AND ie.ativo = TRUE AND ie.controla_estoque = TRUE
        JOIN categorias cat ON cat.id = c.categoria_id AND cat.ativa = TRUE
        WHERE c.ativa = TRUE
        ORDER BY cat.ordem, cat.id, lower(c.nome), c.id
    `);
    const categories = new Map();
    for (const row of result.rows) {
        if (!categories.has(row.categoria_id)) {
            categories.set(row.categoria_id, {
                id: row.categoria_id, nome: row.categoria_nome, icone: row.categoria_icone, itens: []
            });
        }
        categories.get(row.categoria_id).itens.push({
            id: row.id, nome: row.nome, descricao: row.descricao, preco: Number(row.preco),
            foto_url: row.foto_url, disponivel: row.disponivel
        });
    }
    return { categorias: [...categories.values()] };
}
