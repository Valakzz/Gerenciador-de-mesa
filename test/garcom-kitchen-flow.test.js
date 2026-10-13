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

  const key = idempotencyKey();
  const payload = {
    mesa_id: Number(app.mesa.id),
    itens: [
      { comida_id: app.comida, quantidade: 2, observacao: "Sem pimenta" },
      { comida_id: app.bebida, quantidade: 1, observacao: "" }
    ]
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
  assert.equal(kitchenList.body.length, 2);
  const itemIds = kitchenList.body.map((item) => Number(item.id));
  assert.ok(kitchenList.body.every((item) => Number(item.pedido_cabecalho_id) === Number(created.body.pedido.id)));

  const closeKey = idempotencyKey();
  const blocked = await app.json("/pedidos/fechar", {
    role: "caixa",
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

  const persisted = await app.database.query(`
    SELECT p.status AS pedido_status, pi.status_preparo, pi.preco_unitario_snapshot,
           pi.produto_nome_snapshot, m.status AS mesa_status
    FROM pedidos p JOIN pedido_itens pi ON pi.pedido_id = p.id
    JOIN mesas m ON m.id = p.mesa_id
    WHERE p.id = $1 ORDER BY pi.id
  `, [created.body.pedido.id]);
  assert.equal(persisted.rows.length, 2);
  assert.ok(persisted.rows.every((row) => row.pedido_status === "aberto" && row.status_preparo === "entregue"));
  assert.equal(persisted.rows[0].mesa_status, "ocupada");
});
