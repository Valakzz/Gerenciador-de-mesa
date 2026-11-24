import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

async function order(app, mesaId, itens) {
  const created = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ mesa_id: Number(mesaId), garcom_nickname: "Leo", itens })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  return created.body;
}

async function close(app, body) {
  return app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify(body)
  });
}

test("PostgreSQL + web API: transferência de itens entre mesas", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);
  const origem = Number(app.mesa.id);
  const destino = Number(app.mesaCancelamento.id);

  // Pedido A: 3 bebidas (1 paga antes) + 1 prato. Pedido B: 2 bebidas (vai inteiro).
  const a = await order(app, origem, [{ comida_id: app.bebida, quantidade: 3 }, { comida_id: app.comida, quantidade: 1 }]);
  const b = await order(app, origem, [{ comida_id: app.bebida, quantidade: 2 }]);
  const drinkA = a.pedidos.find((item) => Number(item.comida_id) === app.bebida);
  const foodA = a.pedidos.find((item) => Number(item.comida_id) === app.comida);
  const drinkB = b.pedidos[0];
  const paid = await close(app, {
    mesa_id: origem, item_ids: [Number(drinkA.id)], item_quantities: { [drinkA.id]: 1 },
    pagamentos: [{ forma_pagamento: "pix", valor: 5.75 }]
  });
  assert.equal(paid.response.status, 201, JSON.stringify(paid.body));

  const transfer = (mesaId, body, role = "admin") => app.json(`/mesas/${mesaId}/transferir`, {
    role, method: "POST", body: JSON.stringify(body)
  });
  assert.equal((await transfer(origem, { mesa_destino_id: destino, item_ids: [Number(drinkB.id)] }, "garcom")).response.status, 403);
  assert.equal((await transfer(origem, { mesa_destino_id: origem, item_ids: [Number(drinkB.id)] })).response.status, 400);
  assert.equal((await transfer(origem, { mesa_destino_id: destino, item_ids: [] })).response.status, 400);
  assert.equal((await transfer(destino, { mesa_destino_id: origem, item_ids: [Number(drinkB.id)] })).response.status, 409);

  const moved = await transfer(origem, { mesa_destino_id: destino, item_ids: [Number(drinkA.id), Number(drinkB.id)] });
  assert.equal(moved.response.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.unidades, 4);

  const left = await app.json(`/pedidos/${origem}`, { role: "admin" });
  assert.deepEqual(left.body.map((item) => [Number(item.id), Number(item.quantidade)]), [[Number(foodA.id), 1]]);
  const arrived = await app.json(`/pedidos/${destino}`, { role: "admin" });
  const arrivedDrinks = arrived.body.filter((item) => Number(item.comida_id) === app.bebida);
  assert.equal(arrivedDrinks.reduce((sum, item) => sum + Number(item.quantidade), 0), 4);
  // Pedido B mudou de mesa inteiro; a linha parcialmente paga de A foi dividida.
  assert.ok(arrivedDrinks.some((item) => Number(item.id) === Number(drinkB.id)));
  const originalLine = await app.database.query("SELECT quantidade FROM pedido_itens WHERE id = $1", [drinkA.id]);
  assert.equal(Number(originalLine.rows[0].quantidade), 1, "a unidade paga fica na mesa de origem");

  const mesas = await app.database.query("SELECT id, status FROM mesas WHERE id = ANY($1::bigint[])", [[origem, destino]]);
  assert.ok(mesas.rows.every((row) => row.status === "ocupada"));

  // Quantidade parcial: leva 1 das 2 bebidas que voltam para a origem.
  const back = arrivedDrinks.find((item) => Number(item.id) === Number(drinkB.id));
  const partialBack = await transfer(destino, { mesa_destino_id: origem, item_ids: [Number(back.id)], item_quantities: { [back.id]: 1 } });
  assert.equal(partialBack.response.status, 200, JSON.stringify(partialBack.body));
  assert.equal(partialBack.body.unidades, 1);
  const backLine = await app.database.query("SELECT quantidade FROM pedido_itens WHERE id = $1", [back.id]);
  assert.equal(Number(backLine.rows[0].quantidade), 1, "a outra unidade continua no destino");
  assert.equal((await transfer(destino, { mesa_destino_id: origem, item_ids: [Number(back.id)], item_quantities: { [back.id]: 5 } })).response.status, 409);
  assert.equal((await transfer(destino, { mesa_destino_id: origem, item_ids: [Number(back.id)], item_quantities: { 999999: 1 } })).response.status, 400);
  const returned = (await app.json(`/pedidos/${origem}`, { role: "admin" })).body
    .filter((item) => Number(item.comida_id) === app.bebida);
  // Volta tudo da origem para o destino para o restante do teste.
  assert.equal((await transfer(origem, { mesa_destino_id: destino, item_ids: returned.map((item) => Number(item.id)) })).response.status, 200);

  // Leva o resto: a origem fica livre e o pagamento parcial dela entra no relatório.
  const rest = await transfer(origem, { mesa_destino_id: destino, item_ids: [Number(foodA.id)] });
  assert.equal(rest.response.status, 200, JSON.stringify(rest.body));
  const origemStatus = await app.database.query("SELECT status FROM mesas WHERE id = $1", [origem]);
  assert.equal(origemStatus.rows[0].status, "livre");
  const concluded = await app.database.query("SELECT concluido_em FROM historico_pedidos WHERE id = $1", [paid.body.historico.id]);
  assert.ok(concluded.rows[0].concluido_em);
  const header = await app.database.query("SELECT status FROM pedidos WHERE id = $1", [a.pedido.id]);
  assert.equal(header.rows[0].status, "fechado");
});
