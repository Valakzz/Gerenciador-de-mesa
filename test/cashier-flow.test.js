import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: pagamentos divididos, fechamento atômico e cancelamento integral", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);

  const created = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesa.id),
      garcom_nickname: "Nina",
      itens: [
        { comida_id: app.comida, quantidade: 2, observacao: "Sem alho" },
        { comida_id: app.bebida, quantidade: 1, observacao: "" }
      ]
    })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  const reportBefore = await app.json("/caixa/relatorio", { role: "admin" });
  assert.equal(reportBefore.response.status, 200);
  assert.match(reportBefore.body.data, /^\d{4}-\d{2}-\d{2}$/);
  const invalidReportDate = await app.json("/caixa/relatorio?data=2025-02-30", { role: "admin" });
  assert.equal(invalidReportDate.response.status, 400);

  const closeBody = {
    mesa_id: Number(app.mesa.id),
    desconto: 0,
    pagamentos: [
      { forma_pagamento: "dinheiro", valor: 20, valor_recebido: 25.25 },
      { forma_pagamento: "pix", valor: 22.75 }
    ]
  };
  const kitchenItems = await app.json("/pedidos/ativos", { role: "cozinha" });
  assert.equal(kitchenItems.response.status, 200);
  const tableKitchenItems = kitchenItems.body.filter((entry) => Number(entry.mesa_id) === Number(app.mesa.id));
  assert.equal(tableKitchenItems.length, 1);
  assert.equal(Number(tableKitchenItems[0].comida_id), app.comida);
  const waiterItems = await app.json(`/pedidos/${app.mesa.id}`, { role: "garcom" });
  assert.equal(waiterItems.response.status, 200);
  assert.equal(waiterItems.body.find((item) => Number(item.comida_id) === app.bebida).status, "entregue");
  for (const status of ["em_preparo", "pronto"]) {
    const updated = await app.json(`/pedidos/${tableKitchenItems[0].id}`, {
      role: "cozinha",
      method: "PUT",
      body: JSON.stringify({ status })
    });
    assert.equal(updated.response.status, 200, JSON.stringify(updated.body));
  }
  const kitchenCannotDeliver = await app.json(`/pedidos/${tableKitchenItems[0].id}`, {
    role: "cozinha",
    method: "PUT",
    body: JSON.stringify({ status: "entregue" })
  });
  assert.equal(kitchenCannotDeliver.response.status, 403);
  const deliveredByWaiter = await app.json(`/pedidos/${tableKitchenItems[0].id}`, {
    role: "garcom",
    method: "PUT",
    headers: { "X-Waiter-Nickname": "Nina" },
    body: JSON.stringify({ status: "entregue" })
  });
  assert.equal(deliveredByWaiter.response.status, 200, JSON.stringify(deliveredByWaiter.body));
  const key = idempotencyKey();
  const underpaid = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ ...closeBody, pagamentos: [{ forma_pagamento: "pix", valor: 42.74 }] })
  });
  assert.equal(underpaid.response.status, 400);
  assert.match(underpaid.body.error, /exatamente igual/);
  const insufficientCash = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      ...closeBody,
      pagamentos: [
        { forma_pagamento: "dinheiro", valor: 20, valor_recebido: 19.99 },
        { forma_pagamento: "pix", valor: 22.75 }
      ]
    })
  });
  assert.equal(insufficientCash.response.status, 400);
  assert.match(insufficientCash.body.error, /insuficiente/);
  const nonCashChange = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      ...closeBody,
      pagamentos: [
        { forma_pagamento: "dinheiro", valor: 20 },
        { forma_pagamento: "pix", valor: 22.75, valor_recebido: 22.75 }
      ]
    })
  });
  assert.equal(nonCashChange.response.status, 400);
  assert.match(nonCashChange.body.error, /só se aplica/);

  const close = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(closeBody)
  });
  assert.equal(close.response.status, 201, JSON.stringify(close.body));
  assert.equal(close.body.total, 42.75);
  assert.equal(close.body.pagamentos.length, 2);
  assert.equal(close.body.pagamentos[0].troco, 5.25);
  assert.equal(close.body.pagamentos[0].valor_recebido, 25.25);
  const report = await app.json("/caixa/relatorio", { role: "admin" });
  assert.equal(report.response.status, 200);
  assert.equal(
    report.body.total_dinheiro,
    Number(reportBefore.body.total_dinheiro) + 20
  );
  assert.ok(report.body.fechamentos.some((entry) =>
    Number(entry.id) === Number(close.body.historico.id) && entry.garcons.includes("Nina")
  ));
  const closedId = Number(close.body.historico.id);
  for (const query of ["periodo=tudo", "periodo=semana", "periodo=mes", "periodo=dias&dias=1", "periodo=dias&dias=3",
    `periodo=intervalo&inicio=${report.body.data}&fim=${report.body.data}`]) {
    const periodReport = await app.json(`/caixa/relatorio?${query}`, { role: "admin" });
    assert.equal(periodReport.response.status, 200, `${query}: ${JSON.stringify(periodReport.body)}`);
    assert.ok(periodReport.body.fechamentos.some((entry) => Number(entry.id) === closedId), query);
    assert.equal(periodReport.body.quantidade_fechamentos, periodReport.body.fechamentos.length);
  }
  const allTime = await app.json("/caixa/relatorio?periodo=tudo", { role: "admin" });
  assert.equal(allTime.body.inicio, null);
  assert.equal(allTime.body.fim, null);
  const pastRange = await app.json("/caixa/relatorio?periodo=intervalo&inicio=2000-01-01&fim=2000-01-31",
    { role: "admin" });
  assert.equal(pastRange.response.status, 200);
  assert.equal(pastRange.body.fechamentos.length, 0);
  assert.equal(pastRange.body.total_geral, 0);
  const reversedRange = await app.json("/caixa/relatorio?periodo=intervalo&inicio=2000-02-01&fim=2000-01-01",
    { role: "admin" });
  assert.equal(reversedRange.response.status, 400);
  const threeDays = await app.json("/caixa/relatorio?periodo=dias&dias=3", { role: "admin" });
  assert.equal(threeDays.body.fim, report.body.data);
  assert.equal((new Date(threeDays.body.fim) - new Date(threeDays.body.inicio)) / 86400000, 2);
  for (const dias of ["0", "abc", "400"]) {
    const invalidDays = await app.json(`/caixa/relatorio?periodo=dias&dias=${dias}`, { role: "admin" });
    assert.equal(invalidDays.response.status, 400, dias);
  }
  const invalidPeriod = await app.json("/caixa/relatorio?periodo=ano", { role: "admin" });
  assert.equal(invalidPeriod.response.status, 400);
  const replay = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(closeBody)
  });
  assert.equal(replay.response.status, 200);
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.historico.id, close.body.historico.id);

  const history = await app.database.query(
    "SELECT total FROM historico_pedidos WHERE id = $1",
    [close.body.historico.id]
  );
  const historicalItems = await app.database.query(
    "SELECT COUNT(*)::int AS count FROM historico_itens WHERE historico_id = $1",
    [close.body.historico.id]
  );
  const recordedPayments = await app.database.query(`
    SELECT COUNT(*)::int AS count, COALESCE(SUM(valor), 0)::numeric(12,2) AS paid
    FROM pagamentos_declarados WHERE historico_id = $1
  `, [close.body.historico.id]);
  assert.equal(Number(history.rows[0].total), 42.75);
  assert.equal(historicalItems.rows[0].count, 2);
  assert.equal(recordedPayments.rows[0].count, 2);
  assert.equal(Number(recordedPayments.rows[0].paid), 42.75);
  const recordedCash = await app.database.query(
    "SELECT valor_recebido, troco FROM pagamentos_declarados WHERE historico_id = $1 AND forma_pagamento = 'dinheiro'",
    [close.body.historico.id]
  );
  assert.equal(Number(recordedCash.rows[0].valor_recebido), 25.25);
  assert.equal(Number(recordedCash.rows[0].troco), 5.25);

  const persistedOrder = await app.database.query("SELECT status, historico_id FROM pedidos WHERE id = $1", [created.body.pedido.id]);
  assert.equal(persistedOrder.rows[0].status, "fechado");
  assert.equal(Number(persistedOrder.rows[0].historico_id), Number(close.body.historico.id));
  const table = await app.database.query("SELECT status FROM mesas WHERE id = $1", [app.mesa.id]);
  assert.equal(table.rows[0].status, "livre");

  const partialOrder = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesa.id),
      garcom_nickname: "Nina",
      itens: [
        { comida_id: app.comida, quantidade: 2 },
        { comida_id: app.bebida, quantidade: 1 }
      ]
    })
  });
  assert.equal(partialOrder.response.status, 201, JSON.stringify(partialOrder.body));
  const partialFood = partialOrder.body.pedidos.find((item) => Number(item.comida_id) === app.comida);
  const partialDrink = partialOrder.body.pedidos.find((item) => Number(item.comida_id) === app.bebida);
  assert.equal(partialDrink.status, "entregue", "itens de entrega direta já nascem entregues");
  const detailForPartialClose = await app.json(`/caixa/contas/${app.mesa.id}`, { role: "admin" });
  assert.equal(detailForPartialClose.response.status, 200);
  assert.equal(detailForPartialClose.body.itens.find((item) =>
    Number(item.pedido_item_id) === Number(partialDrink.id)
  ).status, "entregue");

  const partialClose = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesa.id),
      item_ids: [Number(partialDrink.id)],
      desconto: 0,
      pagamentos: [{ forma_pagamento: "pix", valor: 5.75 }]
    })
  });
  assert.equal(partialClose.response.status, 201, JSON.stringify(partialClose.body));
  assert.equal(partialClose.body.closed, false);
  assert.equal(partialClose.body.total, 5.75);
  const tableAfterPartialClose = await app.json("/mesas", { role: "admin" });
  assert.equal(
    tableAfterPartialClose.body.find((mesa) => Number(mesa.id) === Number(app.mesa.id)).estado_visual,
    "fechamento_pendente"
  );
  const forbiddenPrint = await app.json(`/mesas/${app.mesa.id}/impressao`, {
    role: "garcom",
    method: "POST",
    body: JSON.stringify({ item_ids: [Number(partialFood.id)] })
  });
  assert.equal(forbiddenPrint.response.status, 403);
  // Pagamento parcial só entra no relatório quando a mesa quitar tudo.
  const partialReport = await app.json("/caixa/relatorio", { role: "admin" });
  assert.ok(!partialReport.body.fechamentos.some((entry) =>
    Number(entry.id) === Number(partialClose.body.historico.id)));
  const remainingDetail = await app.json(`/caixa/contas/${app.mesa.id}`, { role: "admin" });
  assert.equal(remainingDetail.body.itens.length, 1);
  assert.equal(Number(remainingDetail.body.itens[0].pedido_item_id), Number(partialFood.id));
  assert.equal(remainingDetail.body.total, 0);
  const occupiedTable = await app.database.query("SELECT status FROM mesas WHERE id = $1", [app.mesa.id]);
  assert.equal(occupiedTable.rows[0].status, "ocupada");
  const alreadyPaid = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesa.id),
      item_ids: [Number(partialDrink.id)],
      desconto: 0,
      pagamentos: [{ forma_pagamento: "pix", valor: 5.75 }]
    })
  });
  assert.equal(alreadyPaid.response.status, 409);

  for (const [status, role] of [["em_preparo", "cozinha"], ["pronto", "cozinha"], ["entregue", "garcom"]]) {
    const updated = await app.json(`/pedidos/${partialFood.id}`, {
      role,
      method: "PUT",
      headers: role === "garcom" ? { "X-Waiter-Nickname": "Nina" } : {},
      body: JSON.stringify({ status })
    });
    assert.equal(updated.response.status, 200, JSON.stringify(updated.body));
  }
  const oneFoodUnitClose = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesa.id),
      item_ids: [Number(partialFood.id)],
      item_quantities: { [partialFood.id]: 1 },
      desconto: 0,
      pagamentos: [{ forma_pagamento: "pix", valor: 18.5 }]
    })
  });
  assert.equal(oneFoodUnitClose.response.status, 201, JSON.stringify(oneFoodUnitClose.body));
  assert.equal(oneFoodUnitClose.body.closed, false);
  const oneFoodUnitRemaining = await app.json(`/caixa/contas/${app.mesa.id}`, { role: "admin" });
  assert.equal(oneFoodUnitRemaining.body.itens.length, 1);
  assert.equal(Number(oneFoodUnitRemaining.body.itens[0].quantidade), 1);
  assert.equal(oneFoodUnitRemaining.body.total, 18.5);
  const overCloseQuantity = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesa.id),
      item_ids: [Number(partialFood.id)],
      item_quantities: { [partialFood.id]: 2 },
      desconto: 0,
      pagamentos: [{ forma_pagamento: "pix", valor: 37 }]
    })
  });
  assert.equal(overCloseQuantity.response.status, 409);
  const finalPartialClose = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesa.id),
      item_ids: [Number(partialFood.id)],
      item_quantities: { [partialFood.id]: 1 },
      desconto: 0,
      pagamentos: [{ forma_pagamento: "dinheiro", valor: 18.5 }]
    })
  });
  assert.equal(finalPartialClose.response.status, 201, JSON.stringify(finalPartialClose.body));
  assert.equal(finalPartialClose.body.closed, true);
  const finalTable = await app.database.query("SELECT status FROM mesas WHERE id = $1", [app.mesa.id]);
  assert.equal(finalTable.rows[0].status, "livre");
  const groupedReport = await app.json("/caixa/relatorio", { role: "admin" });
  const groupedAccount = groupedReport.body.fechamentos.find((entry) =>
    Number(entry.id) === Number(finalPartialClose.body.historico.id));
  assert.ok(groupedAccount, "a conta paga em partes aparece uma vez, com o id do último fechamento");
  assert.equal(groupedAccount.partes, 3);
  assert.equal(groupedAccount.total, 42.75);
  assert.equal(groupedAccount.pagamentos.length, 3);
  assert.ok(groupedAccount.garcons.includes("Nina"));

  const canceledOrder = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesaCancelamento.id),
      garcom_nickname: "Nina",
      itens: [{ comida_id: app.comida, quantidade: 3 }]
    })
  });
  assert.equal(canceledOrder.response.status, 201);
  const canceledItemId = canceledOrder.body.pedidos[0].id;
  const canceled = await app.json(`/pedidos/${canceledItemId}`, {
    role: "garcom",
    method: "DELETE",
    body: JSON.stringify({ quantidade: 1 })
  });
  assert.equal(canceled.response.status, 200);
  assert.equal(canceled.body.item.status_preparo, "pendente");
  assert.equal(Number(canceled.body.item.quantidade_cancelada), 1);
  const afterPartialCancel = await app.json(`/caixa/contas/${app.mesaCancelamento.id}`, { role: "admin" });
  assert.equal(Number(afterPartialCancel.body.itens[0].quantidade), 2);
  const cancelRemaining = await app.json(`/pedidos/${canceledItemId}`, { role: "garcom", method: "DELETE" });
  assert.equal(cancelRemaining.response.status, 200);
  assert.equal(cancelRemaining.body.item.status_preparo, "cancelado");
  assert.equal(Number(cancelRemaining.body.item.quantidade_cancelada), 3);
  const canceledTable = await app.database.query("SELECT status FROM mesas WHERE id = $1", [app.mesaCancelamento.id]);
  assert.equal(canceledTable.rows[0].status, "livre");
  const canceledHeader = await app.database.query("SELECT status FROM pedidos WHERE id = $1", [canceledOrder.body.pedido.id]);
  assert.equal(canceledHeader.rows[0].status, "cancelado");
});
