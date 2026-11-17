import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: rotas de página não colidem com a API, segurança e SSE", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);

  // Regressão: GET /estoque devolvia a página HTML também para o JavaScript da tela.
  const page = await fetch(`${app.baseUrl}/estoque`, { headers: app.token("admin") });
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  const stock = await app.json("/api/estoque", { role: "admin" });
  assert.equal(stock.response.status, 200);
  assert.ok(Array.isArray(stock.body));

  const unknown = await app.json("/api/rota-inexistente", { role: "admin" });
  assert.equal(unknown.response.status, 404);
  assert.equal(typeof unknown.body.error, "string");

  const health = await fetch(`${app.baseUrl}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });

  const csp = page.headers.get("content-security-policy");
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /script-src-attr 'none'/);
  assert.doesNotMatch(csp, /upgrade-insecure-requests/);
  assert.equal(page.headers.get("access-control-allow-origin"), null);
  assert.equal(page.headers.get("x-powered-by"), null);

  const malformed = await app.json("/api/mesas", {
    role: "admin",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{ invalido"
  });
  assert.equal(malformed.response.status, 400);
  assert.equal(malformed.body.error, "Corpo da requisição não é um JSON válido");

  const unauthenticatedStream = await fetch(`${app.baseUrl}/api/eventos`);
  assert.equal(unauthenticatedStream.status, 401);

  const controller = new AbortController();
  const stream = await fetch(`${app.baseUrl}/api/eventos`, {
    headers: app.token("cozinha"),
    signal: controller.signal
  });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get("content-type"), /text\/event-stream/);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let received = "";
  const readUntil = async (pattern) => {
    while (!pattern.test(received)) {
      const { value, done } = await reader.read();
      if (done) throw new Error("O stream SSE terminou antes do evento esperado");
      received += decoder.decode(value, { stream: true });
    }
  };
  await readUntil(/event: ready/);

  const created = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "X-Waiter-Nickname": "Teo", "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ mesa_id: Number(app.mesaCancelamento.id), itens: [{ comida_id: app.comida, quantidade: 1 }] })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  await readUntil(/event: change\ndata: .*"pedidos"/);

  const rejected = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "X-Waiter-Nickname": "Teo", "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ mesa_id: Number(app.mesaCancelamento.id), itens: [] })
  });
  assert.equal(rejected.response.status, 400);
  controller.abort();
});
