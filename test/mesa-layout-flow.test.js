import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: área, formato e posição da mesa no mapa", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);

  const put = (id, body, role = "admin") => app.json(`/api/mesas/${id}/layout`, {
    role,
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  const created = await app.json("/api/mesas", {
    role: "admin",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ numero: 800000 + Math.floor(Math.random() * 100000) })
  });
  assert.equal(created.response.status, 201);
  const id = created.body.id;

  // Padrão: salão, quadrada, posição automática.
  const before = (await app.json("/api/mesas", { role: "garcom" })).body.find((mesa) => mesa.id === id);
  assert.equal(before.area, "salao");
  assert.equal(before.formato, "quadrada");
  assert.equal(before.mapa_x, null);
  assert.equal(before.mapa_y, null);

  const moved = await put(id, { area: "areia", formato: "redonda", mapa_x: 33.333, mapa_y: 70 });
  assert.equal(moved.response.status, 200);
  assert.deepEqual(
    { area: moved.body.area, formato: moved.body.formato, x: moved.body.mapa_x, y: moved.body.mapa_y },
    { area: "areia", formato: "redonda", x: 33.33, y: 70 }
  );

  // Só o formato: posição e área continuam.
  const reshaped = await put(id, { formato: "retangular" });
  assert.equal(reshaped.body.formato, "retangular");
  assert.equal(reshaped.body.area, "areia");
  assert.equal(reshaped.body.mapa_x, 33.33);

  // null nas duas coordenadas volta para a posição automática.
  const reset = await put(id, { mapa_x: null, mapa_y: null });
  assert.equal(reset.body.mapa_x, null);
  assert.equal(reset.body.mapa_y, null);

  for (const body of [
    { area: "cozinha" },
    { formato: "triangular" },
    { mapa_x: 10 },
    { mapa_x: 101, mapa_y: 5 },
    { mapa_x: 10, mapa_y: null },
    {}
  ]) {
    const invalid = await put(id, body);
    assert.equal(invalid.response.status, 400, JSON.stringify(body));
  }

  assert.equal((await put(id, { area: "varanda" }, "garcom")).response.status, 403);
  assert.equal((await put(999999, { area: "varanda" })).response.status, 404);
});
