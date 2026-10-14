import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: garçom, cozinha, bloqueio de fechamento e reconexão idempotente", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);

  const root = await fetch(`${app.baseUrl}/`);
  assert.equal(root.status, 200);
  assert.match(await root.text(), /Atendimento \| Restaurante/);
  const kitchenPage = await fetch(`${app.baseUrl}/cozinha`);
  assert.equal(kitchenPage.status, 200);
  assert.match(await kitchenPage.text(), /Cozinha/);

  const unauthenticated = await app.json("/mesas");
  assert.equal(unauthenticated.response.status, 401);
  const obsoleteCashierToken = await app.json("/caixa/contas", {
    headers: { Authorization: "Bearer legacy-caixa-token" }
  });
  assert.equal(obsoleteCashierToken.response.status, 401);
  const obsoleteManagementToken = await app.json("/mesas", {
    method: "POST",
    headers: { Authorization: "Bearer legacy-gerencia-token" },
    body: JSON.stringify({ numero: 999999999 })
  });
  assert.equal(obsoleteManagementToken.response.status, 401);

  const forbiddenTableCreation = await app.json("/mesas", {
    role: "garcom",
    method: "POST",
    body: JSON.stringify({ numero: Number(app.mesa.numero) + 1 })
  });
  assert.equal(forbiddenTableCreation.response.status, 403);

  const nextTableNumber = await app.database.query("SELECT COALESCE(MAX(numero), 0) + 1 AS numero FROM mesas");
  const createdTable = await app.json("/mesas", {
    role: "admin",
    method: "POST",
    body: JSON.stringify({ numero: Number(nextTableNumber.rows[0].numero) })
  });
  assert.equal(createdTable.response.status, 201);
  assert.equal(Number(createdTable.body.numero), Number(nextTableNumber.rows[0].numero));
  const managerOrder = await app.json("/pedidos", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(createdTable.body.id),
      garcom_nickname: "Ignorado pela gerência",
      itens: [{ comida_id: app.bebida, quantidade: 1, observacao: "" }]
    })
  });
  assert.equal(managerOrder.response.status, 201, JSON.stringify(managerOrder.body));
  assert.equal(managerOrder.body.pedidos[0].status, "entregue");
  const cancelDeliveredByAdmin = await app.json(`/pedidos/${managerOrder.body.pedidos[0].id}`, {
    role: "admin",
    method: "DELETE"
  });
  assert.equal(cancelDeliveredByAdmin.response.status, 200, JSON.stringify(cancelDeliveredByAdmin.body));
  const replacementManagerOrder = await app.json("/pedidos", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(createdTable.body.id),
      itens: [{ comida_id: app.bebida, quantidade: 1, observacao: "" }]
    })
  });
  assert.equal(replacementManagerOrder.response.status, 201, JSON.stringify(replacementManagerOrder.body));
  const managerCashierDetail = await app.json(`/caixa/contas/${createdTable.body.id}`, { role: "admin" });
  assert.ok(managerCashierDetail.body.itens.every((item) => item.garcom_nickname === "Administração"));
  const missingNickname = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    body: JSON.stringify({
      mesa_id: Number(createdTable.body.id),
      itens: [{ comida_id: app.bebida, quantidade: 1 }]
    })
  });
  assert.equal(missingNickname.response.status, 400);
  const managerClose = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(createdTable.body.id),
      desconto: 0,
      pagamentos: [{ forma_pagamento: "dinheiro", valor: 5.75 }]
    })
  });
  assert.equal(managerClose.response.status, 201, JSON.stringify(managerClose.body));
  assert.equal(managerClose.body.total, 5.75);

  const key = idempotencyKey();
  const payload = {
    mesa_id: Number(app.mesa.id),
    itens: [
      { comida_id: app.comida, quantidade: 2, observacao: "Sem pimenta" },
      { comida_id: app.bebida, quantidade: 1, observacao: "" }
    ],
    garcom_nickname: "Bia"
  };
  const created = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(payload)
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.pedidos.length, 2);
  assert.equal(Number(created.body.pedidos[0].preco_unitario), 18.5);
  assert.equal(created.body.pedidos.find((item) => Number(item.comida_id) === app.comida).status, "pendente");
  assert.equal(created.body.pedidos.find((item) => Number(item.comida_id) === app.bebida).status, "entregue");
  const cashierDetail = await app.json(`/caixa/contas/${app.mesa.id}`, { role: "admin" });
  assert.equal(cashierDetail.response.status, 200);
  assert.ok(cashierDetail.body.itens.every((item) => item.garcom_nickname === "Bia"));
  const adminDetail = await app.json(`/caixa/contas/${app.mesa.id}`, { role: "admin" });
  assert.ok(adminDetail.body.itens.every((item) => item.garcom_nickname === "Bia"));

  const retry = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(payload)
  });
  assert.equal(retry.response.status, 200);
  assert.equal(retry.body.replayed, true);
  assert.equal(retry.body.pedidos.length, 2);

  const kitchenList = await app.json("/pedidos/ativos", { role: "cozinha" });
  assert.equal(kitchenList.response.status, 200);
  const tableKitchenItems = kitchenList.body.filter((item) => Number(item.mesa_id) === Number(app.mesa.id));
  assert.equal(tableKitchenItems.length, 1);
  assert.equal(Number(tableKitchenItems[0].comida_id), app.comida);
  const itemIds = tableKitchenItems.map((item) => Number(item.id));
  assert.ok(tableKitchenItems.every((item) => Number(item.pedido_cabecalho_id) === Number(created.body.pedido.id)));

  const closeKey = idempotencyKey();
  const blocked = await app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": closeKey },
    body: JSON.stringify({
      mesa_id: Number(app.mesa.id),
      desconto: 0,
      pagamentos: [{ forma_pagamento: "dinheiro", valor: 42.75 }]
    })
  });
  assert.equal(blocked.response.status, 409);
  assert.match(blocked.body.error, /entregues/);

  const forgedRole = await app.json("/pedidos/ativos", { headers: { "X-User-Role": "cozinha" } });
  assert.equal(forgedRole.response.status, 401);
  const forbiddenUpdate = await app.json(`/pedidos/${itemIds[0]}`, {
    role: "garcom",
    method: "PUT",
    body: JSON.stringify({ status: "em_preparo" })
  });
  assert.equal(forbiddenUpdate.response.status, 403);

  for (const id of itemIds) {
    for (const status of ["em_preparo", "pronto", "entregue"]) {
      const updated = await app.json(`/pedidos/${id}`, {
        role: "cozinha",
        method: "PUT",
        body: JSON.stringify({ status })
      });
      assert.equal(updated.response.status, 200, JSON.stringify(updated.body));
      assert.equal(updated.body.status_preparo, status);
    }
  }

  const waiterView = await app.json(`/pedidos/${app.mesa.id}`, { role: "garcom" });
  assert.equal(waiterView.response.status, 200);
  assert.equal(waiterView.body.length, 2);
  assert.ok(waiterView.body.every((item) => item.status === "entregue"));
  assert.ok(waiterView.body.every((item) => !Object.hasOwn(item, "garcom_nickname")));
  assert.equal(
    waiterView.body.find((item) => Number(item.comida_id) === app.bebida).status,
    "entregue"
  );

  const persisted = await app.database.query(`
    SELECT p.status AS pedido_status, pi.comida_id, pi.status_preparo, pi.preco_unitario_snapshot,
           pi.produto_nome_snapshot, m.status AS mesa_status
    FROM pedidos p JOIN pedido_itens pi ON pi.pedido_id = p.id
    JOIN mesas m ON m.id = p.mesa_id
    WHERE p.id = $1 ORDER BY pi.id
  `, [created.body.pedido.id]);
  assert.equal(persisted.rows.length, 2);
  assert.ok(persisted.rows.every((row) => row.pedido_status === "aberto" && row.status_preparo === "entregue"));
  assert.equal(persisted.rows.find((row) => Number(row.comida_id) === app.bebida).status_preparo, "entregue");
  assert.equal(persisted.rows[0].mesa_status, "ocupada");

  await app.database.query(
    "UPDATE pedido_itens SET status_preparo = 'pendente' WHERE pedido_id = $1 AND comida_id = $2",
    [created.body.pedido.id, app.bebida]
  );
  const refreshedKitchen = await app.json("/pedidos/ativos", { role: "cozinha" });
  assert.equal(refreshedKitchen.response.status, 200);
  assert.ok(refreshedKitchen.body.every((item) => Number(item.comida_id) !== app.bebida));
  const refreshedWaiter = await app.json(`/pedidos/${app.mesa.id}`, { role: "garcom" });
  assert.equal(
    refreshedWaiter.body.find((item) => Number(item.comida_id) === app.bebida).status,
    "entregue"
  );
  const repairedBeverage = await app.database.query(
    "SELECT status_preparo FROM pedido_itens WHERE pedido_id = $1 AND comida_id = $2",
    [created.body.pedido.id, app.bebida]
  );
  assert.equal(repairedBeverage.rows[0].status_preparo, "entregue");
});
