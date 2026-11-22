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

const TABLE_AREAS = new Set(["salao", "varanda", "areia"]);
const TABLE_SHAPES = new Set(["quadrada", "redonda", "retangular"]);

function parseMapCoordinate(value, field) {
    const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > 100) {
        throw httpError(`${field} deve ser um número entre 0 e 100`, 400);
    }
    return Math.round(number * 100) / 100;
}

export const atualizarLayoutMesa = handle("Não foi possível salvar a posição da mesa", async (request, response) => {
    const mesaId = parsePositiveInteger(request.params.id, "id");
    const body = request.body || {};
    const layout = { posicaoInformada: false, mapaX: null, mapaY: null };
    if (body.area !== undefined) {
        if (!TABLE_AREAS.has(body.area)) throw httpError("Área da mesa inválida", 400);
        layout.area = body.area;
    }
    if (body.formato !== undefined) {
        if (!TABLE_SHAPES.has(body.formato)) throw httpError("Formato da mesa inválido", 400);
        layout.formato = body.formato;
    }
    const hasX = body.mapa_x !== undefined;
    const hasY = body.mapa_y !== undefined;
    if (hasX !== hasY) throw httpError("Informe mapa_x e mapa_y juntos", 400);
    if (hasX) {
        layout.posicaoInformada = true;
        if (body.mapa_x !== null || body.mapa_y !== null) {
            if (body.mapa_x === null || body.mapa_y === null) throw httpError("Informe mapa_x e mapa_y juntos", 400);
            layout.mapaX = parseMapCoordinate(body.mapa_x, "mapa_x");
            layout.mapaY = parseMapCoordinate(body.mapa_y, "mapa_y");
        }
    }
    if (!layout.area && !layout.formato && !layout.posicaoInformada) {
        throw httpError("Nada para atualizar: envie area, formato ou mapa_x/mapa_y", 400);
    }
    response.json(await mesas.updateMesaLayout(mesaId, layout));
});

export const listarMesasDesativadas = handle("Não foi possível carregar as mesas desativadas", async (_request, response) => {
    response.json(await mesas.listInactiveMesas());
});

export const alterarAtivacaoMesa = handle("Não foi possível alterar a mesa", async (request, response) => {
    const mesaId = parsePositiveInteger(request.params.id, "id");
    const ativa = request.body?.ativa;
    if (typeof ativa !== "boolean") throw httpError("Informe ativa: true ou false", 400);
    response.json(await mesas.setMesaActive(mesaId, ativa));
});

export const alterarAberturaArea = handle("Não foi possível alterar a área", async (request, response) => {
    const area = String(request.params.area || "");
    if (!TABLE_AREAS.has(area)) throw httpError("Área da mesa inválida", 400);
    const aberta = request.body?.aberta;
    if (typeof aberta !== "boolean") throw httpError("Informe aberta: true ou false", 400);
    response.json(await mesas.setAreaOpen(area, aberta));
});

export const deletarMesa = handle("Não foi possível remover a mesa", async (request, response) => {
    await mesas.deleteMesa(parsePositiveInteger(request.params.id, "id"));
    response.json({ message: "Mesa removida" });
});
