import { handle } from "../lib/http.js";
import { parsePositiveInteger } from "../lib/validators.js";
import * as menu from "../services/menuService.js";

export const listarComidas = handle("Não foi possível carregar o cardápio", async (_request, response) => {
    response.json(await menu.listFood());
});

export const detalharComida = handle("Não foi possível carregar o produto", async (request, response) => {
    const food = await menu.getFood(parsePositiveInteger(request.params.id, "id"));
    response.json({ food, fillings: [] });
});

export const listarCategorias = handle("Não foi possível carregar as categorias", async (_request, response) => {
    response.json(await menu.listCategories());
});

export const criarCategoria = handle("Não foi possível criar a categoria", async (request, response) => {
    response.status(201).json(await menu.createCategory(request.body));
});

export const cardapioPublico = handle("Não foi possível carregar o cardápio", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    response.json(await menu.getPublicMenu());
});
