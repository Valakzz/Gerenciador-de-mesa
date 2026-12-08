import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../public/js/core/api.js", import.meta.url), "utf8");

/** Executa public/js/core/api.js num "navegador" falso com um fetch controlado pelo teste. */
function createBrowser(fetch) {
  const calls = [];
  const window = {
    location: {
      pathname: "/caixa",
      search: "?aba=1",
      origin: "http://localhost",
      assigned: null,
      assign(url) { this.assigned = url; }
    },
    confirm: () => true,
    fetch: async (url, options = {}) => {
      calls.push({ url, method: options.method || "GET", headers: options.headers, credentials: options.credentials });
      return fetch(url, options, calls);
    }
  };
  vm.runInNewContext(source, {
    window,
    document: { readyState: "complete", querySelectorAll: () => [] },
    Headers,
    URL,
    crypto: { randomUUID: () => "12345678-1234-4234-8234-123456789abc" }
  });
  return { window, calls };
}

test("envia cookies (credentials same-origin) e nunca um token no cabeçalho", async () => {
  const { window, calls } = createBrowser(async () => ({ status: 200, ok: true }));
  await window.apiFetch("/api/mesas");
  assert.equal(calls[0].credentials, "same-origin");
  assert.equal(calls[0].headers.get("Authorization"), null);
});

test("JWT vencido: renova em /api/auth/refresh e repete a chamada uma vez", async () => {
  let refreshed = false;
  const { window, calls } = createBrowser(async (url) => {
    if (url === "/api/auth/refresh") { refreshed = true; return { status: 200, ok: true }; }
    return refreshed ? { status: 200, ok: true } : { status: 401, ok: false };
  });
  const response = await window.apiFetch("/api/mesas");
  assert.equal(response.status, 200);
  assert.deepEqual(calls.map((call) => `${call.method} ${call.url}`), [
    "GET /api/mesas", "POST /api/auth/refresh", "GET /api/mesas"
  ]);
  assert.equal(window.location.assigned, null);
});

test("chamadas simultâneas com JWT vencido compartilham uma única renovação", async () => {
  let refreshed = false;
  const { window, calls } = createBrowser(async (url) => {
    if (url === "/api/auth/refresh") {
      await new Promise((resolve) => setTimeout(resolve, 5));
      refreshed = true;
      return { status: 200, ok: true };
    }
    return refreshed ? { status: 200, ok: true } : { status: 401, ok: false };
  });
  await Promise.all([window.apiFetch("/api/mesas"), window.apiFetch("/api/food"), window.apiFetch("/api/categorias")]);
  assert.equal(calls.filter((call) => call.url === "/api/auth/refresh").length, 1);
});

test("sessão encerrada: volta para o login preservando a tela atual", async () => {
  const { window } = createBrowser(async () => ({ status: 401, ok: false }));
  await window.apiFetch("/api/caixa/contas");
  assert.equal(window.location.assigned, "/login?next=%2Fcaixa%3Faba%3D1");
});

test("criação de pedido e fechamento recebem Idempotency-Key automaticamente", async () => {
  const { window, calls } = createBrowser(async () => ({ status: 201, ok: true }));
  await window.apiFetch("/api/pedidos", { method: "POST", body: "{}" });
  await window.apiFetch("/api/mesas", { method: "POST", body: "{}" });
  assert.equal(calls[0].headers.get("Idempotency-Key"), "12345678-1234-4234-8234-123456789abc");
  assert.equal(calls[1].headers.get("Idempotency-Key"), null);
});
