import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: desativar e reativar mesa", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);

  const setAtiva = (id, ativa, role = "admin") => app.json(`/mesas/${id}/ativa`, {
    role,
    method: "PUT",
    body: JSON.stringify({ ativa })
  });
  const listed = async (id) => (await app.json("/mesas", { role: "garcom" })).body.some((mesa) => mesa.id === id);
  const order = (mesaId) => app.json("/pedidos", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ mesa_id: mesaId, itens: [{ comida_id: app.bebida, quantidade: 1, observacao: "" }] })
  });

  const numero = 700000 + Math.floor(Math.random() * 100000);
  const created = await app.json("/mesas", { role: "admin", method: "POST", body: JSON.stringify({ numero }) });
  assert.equal(created.response.status, 201);
  const id = created.body.id;
  await app.json(`/mesas/${id}/layout`, { role: "admin", method: "PUT", body: JSON.stringify({ mapa_x: 20, mapa_y: 20 }) });

  // Validação e permissões.
  assert.equal((await app.json(`/mesas/${id}/ativa`, { role: "admin", method: "PUT", body: "{}" })).response.status, 400);
  assert.equal((await setAtiva(id, false, "garcom")).response.status, 403);
  assert.equal((await setAtiva(999999, false)).response.status, 404);
  assert.equal((await app.json("/mesas/desativadas", { role: "garcom" })).response.status, 403);

  // Com conta aberta não desativa.
  const opened = await order(id);
  assert.equal(opened.response.status, 201, JSON.stringify(opened.body));
  const blocked = await setAtiva(id, false);
  assert.equal(blocked.response.status, 409);
  assert.ok(await listed(id));

  // Cancela o item e desativa: some da lista, aparece em desativadas sem perder a posição.
  const cancel = await app.json(`/pedidos/${opened.body.pedidos[0].id}`, { role: "admin", method: "DELETE" });
  assert.equal(cancel.response.status, 200, JSON.stringify(cancel.body));
  const off = await setAtiva(id, false);
  assert.equal(off.response.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.ativa, false);
  assert.equal(await listed(id), false);
  const inactive = await app.json("/mesas/desativadas", { role: "admin" });
  assert.ok(inactive.body.some((mesa) => mesa.id === id && Number(mesa.numero) === numero));

  // Mesa desativada não recebe pedido.
  assert.equal((await order(id)).response.status, 409);

  // Reativa: volta à lista no mesmo lugar do mapa.
  const on = await setAtiva(id, true);
  assert.equal(on.response.status, 200);
  const back = (await app.json("/mesas", { role: "garcom" })).body.find((mesa) => mesa.id === id);
  assert.ok(back);
  assert.equal(back.mapa_x, 20);
  assert.equal((await order(id)).response.status, 201);

  // Criar mesa com o número de uma desativada reativa a mesma mesa (sem buraco na numeração).
  const numero2 = numero + 1;
  const second = await app.json("/mesas", { role: "admin", method: "POST", body: JSON.stringify({ numero: numero2 }) });
  assert.equal((await setAtiva(second.body.id, false)).response.status, 200);
  const recreated = await app.json("/mesas", { role: "admin", method: "POST", body: JSON.stringify({ numero: numero2 }) });
  assert.equal(recreated.response.status, 201);
  assert.equal(recreated.body.id, second.body.id);
  assert.equal(recreated.body.ativa, true);
  assert.ok(await listed(second.body.id));
  assert.equal((await app.json("/mesas/desativadas", { role: "admin" })).body.some((mesa) => mesa.id === second.body.id), false);
});
