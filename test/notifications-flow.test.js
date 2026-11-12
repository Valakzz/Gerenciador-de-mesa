import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: notificações de pedido novas e transição única para pronto", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);

  const waiterHeaders = { "X-Waiter-Nickname": "Bia" };
  const kitchenBaseline = await app.json("/pedidos/notificacoes", { role: "cozinha" });
  const waiterBaseline = await app.json("/pedidos/notificacoes", {
    role: "garcom",
    headers: waiterHeaders
  });
  assert.deepEqual(kitchenBaseline.body.events, []);
  assert.deepEqual(waiterBaseline.body.events, []);

  const orderBody = {
    mesa_id: Number(app.mesa.id),
    itens: [
      { comida_id: app.comida, quantidade: 1 },
      { comida_id: app.bebida, quantidade: 2 }
    ]
  };
  const key = idempotencyKey();
  const created = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { ...waiterHeaders, "Idempotency-Key": key },
    body: JSON.stringify(orderBody)
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));

  const received = await app.json(
    `/pedidos/notificacoes?cursor=${kitchenBaseline.body.cursor}`,
    { role: "cozinha" }
  );
  assert.equal(received.body.events.length, 1);
  assert.equal(received.body.events[0].tipo, "pedido_recebido");
  assert.equal(received.body.events[0].pedido_id, String(created.body.pedido.id));
  assert.equal(received.body.events[0].mesa_numero, app.mesa.numero);

  const replay = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { ...waiterHeaders, "Idempotency-Key": key },
    body: JSON.stringify(orderBody)
  });
  assert.equal(replay.response.status, 200);
  assert.equal(replay.body.replayed, true);
  const afterReplay = await app.json(
    `/pedidos/notificacoes?cursor=${received.body.cursor}`,
    { role: "cozinha" }
  );
  assert.deepEqual(afterReplay.body.events, []);

  const firstItemId = created.body.pedidos[0].id;
  for (const status of ["em_preparo", "pronto"]) {
    const updated = await app.json(`/pedidos/${firstItemId}`, {
      role: "cozinha",
      method: "PUT",
      body: JSON.stringify({ status })
    });
    assert.equal(updated.response.status, 200, JSON.stringify(updated.body));
  }
  const ready = await app.json(
    `/pedidos/notificacoes?cursor=${waiterBaseline.body.cursor}`,
    { role: "garcom", headers: waiterHeaders }
  );
  assert.equal(ready.body.events.length, 1);
  assert.equal(ready.body.events[0].tipo, "pedido_pronto");
  assert.equal(ready.body.events[0].pedido_id, String(created.body.pedido.id));

  const secondItemId = created.body.pedidos[1].id;
  for (const status of ["em_preparo", "pronto"]) {
    const updated = await app.json(`/pedidos/${secondItemId}`, {
      role: "cozinha",
      method: "PUT",
      body: JSON.stringify({ status })
    });
    assert.equal(updated.response.status, 200, JSON.stringify(updated.body));
  }
  const afterSecondItem = await app.json(
    `/pedidos/notificacoes?cursor=${ready.body.cursor}`,
    { role: "garcom", headers: waiterHeaders }
  );
  assert.deepEqual(afterSecondItem.body.events, []);

  const otherWaiter = await app.json(
    `/pedidos/notificacoes?cursor=${waiterBaseline.body.cursor}`,
    { role: "garcom", headers: { "X-Waiter-Nickname": "Outro garçom" } }
  );
  assert.deepEqual(otherWaiter.body.events, []);
});
