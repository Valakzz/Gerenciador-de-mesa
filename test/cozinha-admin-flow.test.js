import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: pedido do gerenciador avisa todos os garçons e o admin cancela pela cozinha", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);

  const session = await app.json("/auth/me", { role: "admin" });
  assert.equal(session.body.usuario.perfil, "admin");
  const kitchenSession = await app.json("/auth/me", { role: "cozinha" });
  assert.equal(kitchenSession.body.usuario.perfil, "cozinha");

  const todayBefore = await app.json("/pedidos/resumo-dia", { role: "cozinha" });
  assert.equal(todayBefore.response.status, 200);
  const waiterToday = await app.json("/pedidos/resumo-dia", { role: "garcom", headers: { "X-Waiter-Nickname": "Bia" } });
  assert.equal(waiterToday.response.status, 403);

  const waiters = ["Bia", "Caio"];
  const baselines = {};
  for (const nickname of waiters) {
    const baseline = await app.json("/pedidos/notificacoes", {
      role: "garcom",
      headers: { "X-Waiter-Nickname": nickname }
    });
    baselines[nickname] = baseline.body.cursor;
  }

  const created = await app.json("/pedidos", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ mesa_id: Number(app.mesa.id), itens: [{ comida_id: app.comida, quantidade: 1 }] })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));

  for (const nickname of waiters) {
    const events = await app.json(`/pedidos/notificacoes?cursor=${baselines[nickname]}`, {
      role: "garcom",
      headers: { "X-Waiter-Nickname": nickname }
    });
    assert.deepEqual(events.body.events.map((event) => event.tipo), ["pedido_gerenciador"], nickname);
    assert.equal(events.body.events[0].pedido_id, String(created.body.pedido.id));
  }

  const todayAfter = await app.json("/pedidos/resumo-dia", { role: "cozinha" });
  assert.equal(todayAfter.body.total_pedidos, todayBefore.body.total_pedidos + 1);

  const itemId = created.body.pedidos[0].id;
  const kitchenCancel = await app.json(`/pedidos/${itemId}`, { role: "cozinha", method: "DELETE" });
  assert.equal(kitchenCancel.response.status, 403);
  const started = await app.json(`/pedidos/${itemId}`, {
    role: "cozinha",
    method: "PUT",
    body: JSON.stringify({ status: "em_preparo" })
  });
  assert.equal(started.response.status, 200);
  const adminCancel = await app.json(`/pedidos/${itemId}`, { role: "admin", method: "DELETE" });
  assert.equal(adminCancel.response.status, 200, JSON.stringify(adminCancel.body));
  // Pedido com todos os itens cancelados deixa de contar no total do dia.
  const todayCancelled = await app.json("/pedidos/resumo-dia", { role: "cozinha" });
  assert.equal(todayCancelled.body.total_pedidos, todayBefore.body.total_pedidos);
  const active = await app.json("/pedidos/ativos", { role: "admin" });
  assert.ok(!active.body.some((item) => Number(item.id) === Number(itemId)));
});
