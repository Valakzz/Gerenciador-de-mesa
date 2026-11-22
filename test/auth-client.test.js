import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const authClientSource = await readFile(new URL("../public/js/auth-client.js", import.meta.url), "utf8");

function createBrowser(pathname, { storedValues = {}, logins = [], fetch } = {}) {
  const storage = new Map(Object.entries(storedValues));
  const listeners = {};
  const nicknameInput = { value: "" };
  const logoutButton = {
    addEventListener(event, callback) {
      listeners[event] = callback;
    }
  };
  const dialogs = [];
  const window = {
    location: { pathname, origin: "http://localhost", reloadCalled: false, reload() { this.reloadCalled = true; } },
    showLoginDialog(options) {
      dialogs.push(options);
      return Promise.resolve(logins.shift() ?? null);
    },
    confirm: () => true,
    alert() {},
    fetch: fetch || (async () => ({ status: 200 }))
  };
  const context = {
    window,
    document: {
      getElementById(id) {
        if (id === "logoutButton") return pathname === "/caixa" ? null : logoutButton;
        if (id === "waiterNickname") return nicknameInput;
        return null;
      }
    },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key)
    },
    Headers,
    URL,
    crypto: { randomUUID: () => "12345678-1234-4234-8234-123456789abc" }
  };
  vm.runInNewContext(authClientSource, context);
  return { window, storage, listeners, nicknameInput, dialogs };
}

test("manager replaces an outdated or underprivileged token with ADMIN_TOKEN", async () => {
  const usedTokens = [];
  const browser = createBrowser("/gerenciador", {
    storedValues: { "restaurantAccessToken:v2:/gerenciador": "old-waiter-token" },
    logins: [{ token: "new-admin-token" }],
    fetch: async (_url, options) => {
      const token = options.headers.get("Authorization");
      usedTokens.push(token);
      return { status: token === "Bearer new-admin-token" ? 200 : 403 };
    }
  });

  const response = await browser.window.apiFetch("/api/mesas");

  assert.equal(response.status, 200);
  assert.deepEqual(usedTokens, ["Bearer old-waiter-token", "Bearer new-admin-token"]);
  assert.equal(browser.storage.get("restaurantAccessToken:v2:/gerenciador"), "new-admin-token");
  assert.equal(browser.dialogs.length, 1);
  assert.match(browser.dialogs[0].message, /ADMIN_TOKEN/);
});

test("manager reuses the administrator token for order creation without asking again", async () => {
  const received = [];
  const browser = createBrowser("/gerenciador", {
    storedValues: { "restaurantAccessToken:v2:/gerenciador": "admin-token" },
    fetch: async (_url, options) => {
      received.push([options.headers.get("Authorization"), options.headers.get("Idempotency-Key")]);
      return { status: 201 };
    }
  });

  const response = await browser.window.apiFetch("/api/pedidos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mesa_id: 10, itens: [{ comida_id: 4, quantidade: 1 }] })
  });

  assert.equal(response.status, 201);
  assert.deepEqual(received, [["Bearer admin-token", "12345678-1234-4234-8234-123456789abc"]]);
  assert.equal(browser.dialogs.length, 0);
});

test("a validated admin token is reused on the kitchen and other admin screens, but never on the waiter screen", async () => {
  const manager = createBrowser("/gerenciador", {
    logins: [{ token: "admin-token" }],
    fetch: async () => ({ status: 200, ok: true })
  });
  await manager.window.apiFetch("/api/mesas");
  assert.equal(manager.storage.get("restaurantAccessToken:v2:admin"), "admin-token");
  const shared = Object.fromEntries(manager.storage);

  for (const pathname of ["/cozinha", "/caixa"]) {
    const seen = [];
    const browser = createBrowser(pathname, {
      storedValues: shared,
      fetch: async (_url, options) => {
        seen.push(options.headers.get("Authorization"));
        return { status: 200, ok: true };
      }
    });
    await browser.window.apiFetch("/api/pedidos/ativos");
    assert.deepEqual(seen, ["Bearer admin-token"], pathname);
    assert.equal(browser.dialogs.length, 0, pathname);
  }

  const waiter = createBrowser("/garcom", {
    storedValues: shared,
    logins: [{ token: "waiter-token", nickname: "Bia" }],
    fetch: async () => ({ status: 200, ok: true })
  });
  await waiter.window.apiFetch("/api/mesas");
  assert.equal(waiter.dialogs.length, 1);
  assert.equal(waiter.storage.get("restaurantAccessToken:v2:/garcom"), "waiter-token");
});

test("concurrent requests share a single login screen", async () => {
  const browser = createBrowser("/cozinha", {
    logins: [{ token: "kitchen-token" }],
    fetch: async (_url, options) => ({ status: options.headers.get("Authorization") === "Bearer kitchen-token" ? 200 : 401 })
  });

  const responses = await Promise.all([
    browser.window.apiFetch("/api/pedidos/ativos"),
    browser.window.apiFetch("/api/pedidos/notificacoes")
  ]);

  assert.deepEqual(responses.map((response) => response.status), [200, 200]);
  assert.equal(browser.dialogs.length, 1);
});

test("waiter login collects token and nickname, and logout clears both after confirmation", async () => {
  const headersSeen = [];
  const browser = createBrowser("/garcom", {
    logins: [{ token: "waiter-token", nickname: "Bia" }],
    fetch: async (_url, options) => {
      headersSeen.push(options.headers.get("X-Waiter-Nickname"));
      return { status: 200 };
    }
  });

  await browser.window.apiFetch("/api/mesas");

  assert.equal(browser.dialogs[0].needsNickname, true);
  assert.equal(browser.storage.get("restaurantAccessToken:v2:/garcom"), "waiter-token");
  assert.equal(browser.storage.get("restaurantWaiterNickname"), "Bia");
  assert.equal(browser.nicknameInput.value, "Bia");
  assert.deepEqual(headersSeen, ["Bia"]);

  browser.listeners.click();

  assert.equal(browser.storage.has("restaurantAccessToken:v2:/garcom"), false);
  assert.equal(browser.storage.has("restaurantWaiterNickname"), false);
  assert.equal(browser.window.location.reloadCalled, true);
});
