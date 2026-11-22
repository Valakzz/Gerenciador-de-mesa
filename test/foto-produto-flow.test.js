import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

// PNG 1x1 válido.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

test("PostgreSQL + web API: foto do produto é validada, salva e servida", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);
  const item = (await app.json("/estoque", { role: "admin" })).body
    .find((entry) => Number(entry.comida_id) === app.comida);

  const upload = (body, type) => fetch(`${app.baseUrl}/api/estoque/${item.id}/foto`, {
    method: "PUT", headers: { ...app.token("admin"), "Content-Type": type }, body
  });
  const forbidden = await fetch(`${app.baseUrl}/api/estoque/${item.id}/foto`, {
    method: "PUT", headers: { ...app.token("garcom"), "Content-Type": "image/png" }, body: PNG
  });
  assert.equal(forbidden.status, 403);
  const fake = await upload(Buffer.from("<script>alert(1)</script>............"), "image/png");
  assert.equal(fake.status, 415);

  const saved = await upload(PNG, "image/png");
  assert.equal(saved.status, 200);
  const savedBody = await saved.json();
  assert.match(savedBody.foto_url, /^\/uploads\/produtos\/\d+-[0-9a-f-]+\.png$/);
  const image = await fetch(`${app.baseUrl}${savedBody.foto_url}`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.ok((await image.arrayBuffer()).byteLength === PNG.length);
  const food = (await app.json("/food", { role: "garcom" })).body.find((entry) => Number(entry.id) === app.comida);
  assert.equal(food.foto_url, savedBody.foto_url);

  const traversal = await fetch(`${app.baseUrl}/uploads/../.env`);
  assert.notEqual(traversal.status, 200);

  const removed = await app.json(`/estoque/${item.id}/foto`, { role: "admin", method: "DELETE" });
  assert.equal(removed.response.status, 200);
  assert.equal(removed.body.foto_url, null);
  assert.equal((await fetch(`${app.baseUrl}${savedBody.foto_url}`)).status, 404);
});
