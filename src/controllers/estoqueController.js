import { httpError } from "../lib/errors.js";
import { handle } from "../lib/http.js";
import * as estoque from "../services/estoqueService.js";

function itemId(request) {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw httpError("Identificador inválido", 400);
    return id;
}

export const listarEstoque = handle("Não foi possível carregar o estoque", async (request, response) => {
    response.json(await estoque.listStock({
        search: request.query.q,
        includeInactive: request.query.inativos === "true"
    }));
});

export const criarItemEstoque = handle("Não foi possível cadastrar o item de estoque", async (request, response) => {
    response.status(201).json(await estoque.createStockItem(request.body));
});

export const atualizarItemEstoque = handle("Não foi possível atualizar o item de estoque", async (request, response) => {
    response.json(await estoque.updateStockItem(itemId(request), request.body));
});

export const movimentarEstoque = handle("Não foi possível registrar a movimentação de estoque", async (request, response) => {
    const result = await estoque.moveStock(itemId(request), request.body, request.get("Idempotency-Key"));
    response.status(result.status).json(result.body);
});

export const listarMovimentacoesEstoque = handle("Não foi possível carregar o histórico do estoque", async (request, response) => {
    response.json(await estoque.listStockMovements(itemId(request)));
});

export const inativarItemEstoque = handle("Não foi possível inativar o item de estoque", async (request, response) => {
    response.json(await estoque.deactivateStockItem(itemId(request)));
});

export const enviarFotoProduto = handle("Não foi possível salvar a foto", async (request, response) => {
    response.json(await estoque.setProductPhoto(itemId(request), request.body));
});

export const removerFotoProduto = handle("Não foi possível remover a foto", async (request, response) => {
    response.json(await estoque.removeProductPhoto(itemId(request)));
});
