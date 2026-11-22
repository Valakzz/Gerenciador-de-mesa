import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: fechar e reabrir uma área inteira", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);

  const setArea = (area, aberta, role = "admin") => app.json(`/mesas/areas/${area}`, {
    role,
    method: "PUT",
    body: JSON.stringify({ aberta })
  });
  const createIn = async (numero, area, x) => {
    const created = await app.json("/mesas", { role: "admin", method: "POST", body: JSON.stringify({ numero }) });
    assert.equal(created.response.status, 201);
    await app.json(`/mesas/${created.body.id}/layout`, {
      role: "admin",
      method: "PUT",
      body: JSON.stringify({ area, mapa_x: x, mapa_y: 70 })
    });
    return created.body.id;
  };
  const activeIds = async () => new Set((await app.json("/mesas", { role: "garcom" })).body.map((mesa) => mesa.id));

  // Isola o teste: tira da areia as mesas que outros testes deixaram lá.
  await app.database.query("UPDATE mesas SET area = 'salao' WHERE area = 'areia'");

  const base = 600000 + Math.floor(Math.random() * 90000);
  const a = await createIn(base, "areia", 10);
  const b = await createIn(base + 1, "areia", 30);
  const quebrada = await createIn(base + 2, "areia", 50);
  const noSalao = await createIn(base + 3, "salao", 20);
  // Uma mesa desativada sozinha antes de fechar a área.
  await app.json(`/mesas/${quebrada}/ativa`, { role: "admin", method: "PUT", body: JSON.stringify({ ativa: false }) });

  // Validação e permissões.
  assert.equal((await setArea("cozinha", false)).response.status, 400);
  assert.equal((await app.json("/mesas/areas/areia", { role: "admin", method: "PUT", body: "{}" })).response.status, 400);
  assert.equal((await setArea("areia", false, "garcom")).response.status, 403);

  // Conta aberta numa mesa da área impede fechar, e nada muda.
  const opened = await app.json("/pedidos", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ mesa_id: a, itens: [{ comida_id: app.bebida, quantidade: 1, observacao: "" }] })
  });
  assert.equal(opened.response.status, 201, JSON.stringify(opened.body));
  const blocked = await setArea("areia", false);
  assert.equal(blocked.response.status, 409);
  assert.match(blocked.body.error, new RegExp(String(base)));
  assert.ok((await activeIds()).has(b));
  await app.json(`/pedidos/${opened.body.pedidos[0].id}`, { role: "admin", method: "DELETE" });

  // Fecha: as mesas da areia saem; o salão não muda.
  const closed = await setArea("areia", false);
  assert.equal(closed.response.status, 200, JSON.stringify(closed.body));
  assert.deepEqual(closed.body.mesas, [base, base + 1]);
  let ativas = await activeIds();
  assert.equal(ativas.has(a), false);
  assert.equal(ativas.has(b), false);
  assert.ok(ativas.has(noSalao));
  const inactive = (await app.json("/mesas/desativadas", { role: "admin" })).body;
  assert.equal(inactive.find((mesa) => mesa.id === a).fechada_com_area, true);
  assert.equal(inactive.find((mesa) => mesa.id === quebrada).fechada_com_area, false);

  // Reabre: voltam só as que fecharam com a área, no mesmo lugar.
  const reopened = await setArea("areia", true);
  assert.equal(reopened.response.status, 200);
  assert.deepEqual(reopened.body.mesas, [base, base + 1]);
  const lista = (await app.json("/mesas", { role: "garcom" })).body;
  ativas = new Set(lista.map((mesa) => mesa.id));
  assert.ok(ativas.has(a) && ativas.has(b));
  assert.equal(ativas.has(quebrada), false);
  assert.equal(lista.find((mesa) => mesa.id === b).mapa_x, 30);
});
