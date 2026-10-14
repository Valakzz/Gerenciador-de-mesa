import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const authClientSource = await readFile(new URL("../public/js/auth-client.js", import.meta.url), "utf8");

function createBrowser(pathname, { storedValues = {}, prompts = [], fetch } = {}) {
  const storage = new Map(Object.entries(storedValues));
  const listeners = {};
  const nicknameInput = { value: "" };
  const logoutButton = {
    addEventListener(event, callback) {
      listeners[event] = callback;
    }
  };
  const promptMessages = [];
  const window = {
    location: { pathname, origin: "http://localhost", reloadCalled: false, reload() { this.reloadCalled = true; } },
    prompt(message) {
      promptMessages.push(message);
      return prompts.shift() ?? null;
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
  return { window, storage, listeners, nicknameInput, promptMessages };
}

test("manager replaces an outdated or underprivileged token with ADMIN_TOKEN", async () => {
  const usedTokens = [];
  const browser = createBrowser("/gerenciador", {
    storedValues: { "restaurantAccessToken:v2:/gerenciador": "old-waiter-token" },
    prompts: ["new-admin-token"],
    fetch: async (_url, options) => {
      const token = options.headers.get("Authorization");
      usedTokens.push(token);
      return { status: token === "Bearer new-admin-token" ? 200 : 403 };
    }
  });

  const response = await browser.window.apiFetch("/mesas");

  assert.equal(response.status, 200);
  assert.deepEqual(usedTokens, ["Bearer old-waiter-token", "Bearer new-admin-token"]);
  assert.equal(browser.storage.get("restaurantAccessToken:v2:/gerenciador"), "new-admin-token");
  assert.match(browser.promptMessages[0], /ADMIN_TOKEN/);
});

test("manager reuses the administrator token for order creation without prompting again", async () => {
  const receivedAuthorization = [];
  const browser = createBrowser("/gerenciador", {
    storedValues: { "restaurantAccessToken:v2:/gerenciador": "admin-token" },
    fetch: async (_url, options) => {
      receivedAuthorization.push(options.headers.get("Authorization"));
      return { status: 201 };
    }
  });

  const response = await browser.window.apiFetch("/pedidos", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "a-key" },
    body: JSON.stringify({ mesa_id: 10, itens: [{ comida_id: 4, quantidade: 1 }] })
  });

  assert.equal(response.status, 201);
  assert.deepEqual(receivedAuthorization, ["Bearer admin-token"]);
  assert.equal(browser.promptMessages.length, 0);
});

test("waiter login collects token and nickname, and logout clears both after confirmation", async () => {
  const browser = createBrowser("/garcom", {
    prompts: ["waiter-token", "Bia"]
  });

  await browser.window.apiFetch("/mesas");

  assert.equal(browser.storage.get("restaurantAccessToken:v2:/garcom"), "waiter-token");
  assert.equal(browser.storage.get("restaurantWaiterNickname"), "Bia");
  assert.equal(browser.nicknameInput.value, "Bia");

  browser.listeners.click();

  assert.equal(browser.storage.has("restaurantAccessToken:v2:/garcom"), false);
  assert.equal(browser.storage.has("restaurantWaiterNickname"), false);
  assert.equal(browser.window.location.reloadCalled, true);
});
