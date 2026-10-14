import test from "node:test";
import assert from "node:assert/strict";
import { authenticate } from "../src/middleware/auth.js";

test("authentication accepts only the waiter, kitchen, and administrator tokens", () => {
  const previousEnvironment = {
    GARCOM_TOKEN: process.env.GARCOM_TOKEN,
    COZINHA_TOKEN: process.env.COZINHA_TOKEN,
    ADMIN_TOKEN: process.env.ADMIN_TOKEN,
    CAIXA_TOKEN: process.env.CAIXA_TOKEN,
    GERENCIA_TOKEN: process.env.GERENCIA_TOKEN
  };
  Object.assign(process.env, {
    GARCOM_TOKEN: "test-waiter-token",
    COZINHA_TOKEN: "test-kitchen-token",
    ADMIN_TOKEN: "test-admin-token",
    CAIXA_TOKEN: "obsolete-cashier-token",
    GERENCIA_TOKEN: "obsolete-management-token"
  });

  try {
    for (const [token, role] of [
      ["test-waiter-token", "garcom"],
      ["test-kitchen-token", "cozinha"],
      ["test-admin-token", "admin"]
    ]) {
      const request = { get: () => `Bearer ${token}` };
      const response = {
        statusCode: null,
        body: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(body) {
          this.body = body;
          return this;
        }
      };
      let proceeded = false;
      authenticate(request, response, () => { proceeded = true; });
      assert.equal(proceeded, true);
      assert.deepEqual(request.auth, { role });
    }

    for (const token of ["obsolete-cashier-token", "obsolete-management-token"]) {
      const request = { get: () => `Bearer ${token}` };
      const response = {
        statusCode: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json() {
          return this;
        }
      };
      let proceeded = false;
      authenticate(request, response, () => { proceeded = true; });
      assert.equal(proceeded, false);
      assert.equal(response.statusCode, 401);
    }
  } finally {
    for (const [key, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
