import { handle } from "../lib/http.js";
import { parsePositiveInteger } from "../lib/validators.js";
import * as caixa from "../services/caixaService.js";

export const listarContasAbertas = handle("Não foi possível carregar as contas abertas", async (_request, response) => {
    response.json(await caixa.listOpenAccounts());
});

export const detalharConta = handle("Não foi possível carregar a conta", async (request, response) => {
    const mesaId = parsePositiveInteger(request.params.mesaId, "mesaId");
    response.json(await caixa.getAccountDetail(mesaId, { includeWaiter: request.auth?.role === "admin" }));
});

export const relatorioCaixa = handle("Não foi possível carregar o relatório do caixa", async (request, response) => {
    response.json(await caixa.getCashReport(request.query.data, { includeWaiters: request.auth?.role === "admin" }));
});

export const fecharConta = handle("Não foi possível fechar a conta", async (request, response) => {
    const result = await caixa.closeAccount({
        body: request.body,
        idempotencyKey: request.get("Idempotency-Key")
    });
    response.status(result.status).json(result.body);
});
