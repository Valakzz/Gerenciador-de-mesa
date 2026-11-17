import { httpError } from "../lib/errors.js";
import { handle } from "../lib/http.js";
import { parsePositiveInteger } from "../lib/validators.js";
import * as mesas from "../services/mesasService.js";

const TABLE_STATUSES = new Set(["livre", "ocupada"]);

export const criarMesa = handle("Não foi possível criar a mesa", async (request, response) => {
    const numero = parsePositiveInteger(request.body?.numero, "numero");
    response.status(201).json(await mesas.createMesa(numero));
});

export const listarMesas = handle("Não foi possível carregar as mesas", async (_request, response) => {
    response.json(await mesas.listMesas());
});

export const marcarContaImpressa = handle("Não foi possível registrar a impressão", async (request, response) => {
    const mesaId = parsePositiveInteger(request.params.id, "id");
    const rawItemIds = request.body?.item_ids;
    if (!Array.isArray(rawItemIds) || rawItemIds.length < 1 || rawItemIds.length > 50) {
        throw httpError("Selecione ao menos um item válido para imprimir", 400);
    }
    const itemIds = [...new Set(rawItemIds.map((id) => parsePositiveInteger(id, "item_ids")))];
    if (itemIds.length !== rawItemIds.length) throw httpError("A seleção contém itens duplicados", 400);
    response.json(await mesas.markBillPrinted(mesaId, itemIds));
});

export const atualizarMesa = handle("Não foi possível atualizar a mesa", async (request, response) => {
    const mesaId = parsePositiveInteger(request.params.id, "id");
    const status = String(request.body?.status || "").trim().toLowerCase();
    if (!TABLE_STATUSES.has(status)) throw httpError("Status da mesa inválido", 400);
    response.json(await mesas.updateMesaStatus(mesaId, status));
});

export const deletarMesa = handle("Não foi possível remover a mesa", async (request, response) => {
    await mesas.deleteMesa(parsePositiveInteger(request.params.id, "id"));
    response.json({ message: "Mesa removida" });
});
