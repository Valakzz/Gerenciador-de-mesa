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

  const closeBody = {
    mesa_id: Number(app.mesa.id),
    desconto: 0,
    pagamentos: [
      { forma_pagamento: "dinheiro", valor: 20 },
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
  for (const item of tableKitchenItems) {
    for (const status of ["em_preparo", "pronto", "entregue"]) {
      const updated = await app.json(`/pedidos/${item.id}`, {
        role: "cozinha",
        method: "PUT",
        body: JSON.stringify({ status })
      });
      assert.equal(updated.response.status, 200, JSON.stringify(updated.body));
    }
  }
  const key = idempotencyKey();
  const underpaid = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ ...closeBody, pagamentos: [{ forma_pagamento: "pix", valor: 42.74 }] })
  });
  assert.equal(underpaid.response.status, 400);
  assert.match(underpaid.body.error, /exatamente igual/);

  const close = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(closeBody)
  });
  assert.equal(close.response.status, 201, JSON.stringify(close.body));
  assert.equal(close.body.total, 42.75);
  assert.equal(close.body.pagamentos.length, 2);
  const report = await app.json("/caixa/relatorio", { role: "admin" });
  assert.equal(report.response.status, 200);
  assert.equal(
    report.body.total_dinheiro,
    Number(reportBefore.body.total_dinheiro) + 20
  );
  assert.ok(report.body.fechamentos.some((entry) =>
    Number(entry.id) === Number(close.body.historico.id) && entry.garcons.includes("Nina")
  ));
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

  const persistedOrder = await app.database.query("SELECT status, historico_id FROM pedidos WHERE id = $1", [created.body.pedido.id]);
  assert.equal(persistedOrder.rows[0].status, "fechado");
  assert.equal(Number(persistedOrder.rows[0].historico_id), Number(close.body.historico.id));
  const table = await app.database.query("SELECT status FROM mesas WHERE id = $1", [app.mesa.id]);
  assert.equal(table.rows[0].status, "livre");

  const canceledOrder = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesaCancelamento.id),
      garcom_nickname: "Nina",
      itens: [{ comida_id: app.comida, quantidade: 1 }]
    })
  });
  assert.equal(canceledOrder.response.status, 201);
  const canceledItemId = canceledOrder.body.pedidos[0].id;
  const canceled = await app.json(`/pedidos/${canceledItemId}`, { role: "garcom", method: "DELETE" });
  assert.equal(canceled.response.status, 200);
  assert.equal(canceled.body.item.status_preparo, "cancelado");
  const canceledTable = await app.database.query("SELECT status FROM mesas WHERE id = $1", [app.mesaCancelamento.id]);
  assert.equal(canceledTable.rows[0].status, "livre");
  const canceledHeader = await app.database.query("SELECT status FROM pedidos WHERE id = $1", [canceledOrder.body.pedido.id]);
  assert.equal(canceledHeader.rows[0].status, "cancelado");
});
