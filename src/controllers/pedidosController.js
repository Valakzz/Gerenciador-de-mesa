import { handle } from "../lib/http.js";
import { normalizeWaiterNickname, parsePositiveInteger } from "../lib/validators.js";
import * as notificacoes from "../services/notificacoesService.js";
import * as pedidos from "../services/pedidosService.js";

export const criarPedido = handle("Não foi possível registrar o pedido", async (request, response) => {
    const result = await pedidos.createOrder({
        role: request.auth?.role,
        nicknameHeader: request.get("X-Waiter-Nickname"),
        body: request.body,
        idempotencyKey: request.get("Idempotency-Key")
    });
    response.status(result.replayed ? 200 : 201).json(result.body);
});

export const listarPedidosAtivos = handle("Não foi possível carregar os pedidos ativos", async (_request, response) => {
    response.json(await pedidos.listKitchenItems());
});

export const resumoPedidosDoDia = handle("Não foi possível contar os pedidos do dia", async (_request, response) => {
    response.json(await pedidos.countTodayOrders());
});

export const listarPedidosDaMesa = handle("Não foi possível carregar os pedidos da mesa", async (request, response) => {
    response.json(await pedidos.listMesaItems(parsePositiveInteger(request.params.mesaId, "mesaId")));
});

export const listarMeusPedidos = handle("Não foi possível carregar seus pedidos", async (request, response) => {
    response.json(await pedidos.listWaiterItems(normalizeWaiterNickname(request.get("X-Waiter-Nickname"))));
});

export const listarNotificacoesPedidos = handle("Não foi possível carregar as notificações", async (request, response) => {
    const role = request.auth.role;
    response.json(await notificacoes.listNotifications({
        cursor: request.query.cursor,
        role,
        nickname: role === "garcom" ? normalizeWaiterNickname(request.get("X-Waiter-Nickname")) : null
    }));
});

export const atualizarItemPedido = handle("Não foi possível atualizar o item do pedido", async (request, response) => {
    response.json(await pedidos.updateOrderItem({
        itemId: parsePositiveInteger(request.params.id, "id"),
        role: request.auth?.role,
        nicknameHeader: request.get("X-Waiter-Nickname"),
        body: request.body
    }));
});

export const cancelarItemPedido = handle("Não foi possível cancelar o item", async (request, response) => {
    response.json(await pedidos.cancelOrderItem({
        itemId: parsePositiveInteger(request.params.id, "id"),
        role: request.auth?.role,
        quantidade: request.body?.quantidade
    }));
});

export const transferirItens = handle("Não foi possível transferir os itens", async (request, response) => {
    response.json(await pedidos.transferItems({
        mesaId: parsePositiveInteger(request.params.id, "id"),
        body: request.body
    }));
});
