import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: estoque administrativo e movimentações idempotentes", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);

  const forbidden = await app.json("/estoque", { role: "garcom" });
  assert.equal(forbidden.response.status, 403);

  const created = await app.json("/estoque", {
    role: "admin",
    method: "POST",
    body: JSON.stringify({
      nome: `Farinha teste ${Date.now()}`,
      unidade_medida: "kg",
      quantidade: 0,
      quantidade_minima: 2,
      categoria: "Insumos",
      descricao: "Item de teste"
    })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.estoque_baixo, true);

  const key = idempotencyKey();
  const incoming = await app.json(`/estoque/${created.body.id}/movimentacoes`, {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify({ tipo: "entrada", quantidade: 10.001 })
  });
  assert.equal(incoming.response.status, 201, JSON.stringify(incoming.body));
  assert.equal(Number(incoming.body.saldo_novo), 10.001);

  const replay = await app.json(`/estoque/${created.body.id}/movimentacoes`, {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify({ tipo: "entrada", quantidade: 10.001 })
  });
  assert.equal(replay.response.status, 200);
  assert.equal(replay.body.replayed, true);

  const conflictingReplay = await app.json(`/estoque/${created.body.id}/movimentacoes`, {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify({ tipo: "entrada", quantidade: 2 })
  });
  assert.equal(conflictingReplay.response.status, 409);

  const insufficient = await app.json(`/estoque/${created.body.id}/movimentacoes`, {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ tipo: "saida", quantidade: 11 })
  });
  assert.equal(insufficient.response.status, 409);

  const history = await app.json(`/estoque/${created.body.id}/movimentacoes`, { role: "admin" });
  assert.equal(history.response.status, 200);
  assert.equal(history.body.length, 1);
  assert.equal(Number(history.body[0].saldo_novo), 10.001);

  const inactive = await app.json(`/estoque/${created.body.id}/inativar`, {
    role: "admin",
    method: "POST"
  });
  assert.equal(inactive.response.status, 200);
  const activeList = await app.json("/estoque", { role: "admin" });
  assert.ok(activeList.body.every((item) => Number(item.id) !== Number(created.body.id)));
  const allItems = await app.json("/estoque?inativos=true", { role: "admin" });
  assert.ok(allItems.body.some((item) => Number(item.id) === Number(created.body.id) && !item.ativo));
});
