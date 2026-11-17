import { database } from "../config/database.js";
import { httpError } from "../lib/errors.js";

export async function listFood() {
    const result = await database.query("SELECT * FROM comidas WHERE ativa = TRUE ORDER BY id");
    return result.rows;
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
