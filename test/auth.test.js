import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "segredo-de-teste-unitario-com-mais-de-32-caracteres";

const { hashPassword, verifyPassword, needsRehash } = await import("../src/lib/password.js");
const { signAccessToken } = await import("../src/lib/jwt.js");
const { authenticate, allowRoles, requirePage, rejectCrossSite } = await import("../src/middleware/auth.js");
const { getJwtSecret } = await import("../src/config/auth.js");

function fakeResponse() {
  return {
    statusCode: null,
    body: null,
    redirectedTo: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    redirect(code, location) { this.statusCode = code; this.redirectedTo = location; return this; }
  };
}

function fakeRequest({ cookie = "", headers = {}, method = "GET", originalUrl = "/" } = {}) {
  const all = { cookie, ...headers };
  const lower = Object.fromEntries(Object.entries(all).map(([key, value]) => [key.toLowerCase(), value]));
  return { method, originalUrl, headers: lower, get: (name) => lower[name.toLowerCase()] };
}

function accessCookie(overrides = {}) {
  const token = signAccessToken({ userId: 7, sessionId: 3, perfil: "garcom", nome: "Bia", usuario: "bia", ...overrides });
  return `gm_access=${token}`;
}

function run(middleware, request) {
  const response = fakeResponse();
  let proceeded = false;
  middleware(request, response, () => { proceeded = true; });
  return { response, proceeded };
}

test("senhas são guardadas com scrypt e sal aleatório", async () => {
  const first = await hashPassword("senha-forte-123");
  const second = await hashPassword("senha-forte-123");
  assert.match(first, /^scrypt\$\d+\$\d+\$\d+\$/);
  assert.notEqual(first, second, "o mesmo texto precisa gerar hashes diferentes");
  assert.equal(first.includes("senha-forte-123"), false);
  assert.equal(await verifyPassword("senha-forte-123", first), true);
  assert.equal(await verifyPassword("senha-errada", first), false);
  assert.equal(await verifyPassword("qualquer", "lixo"), false);
  assert.equal(needsRehash(first), false);
  assert.equal(needsRehash("scrypt$1024$8$1$abc$def"), true);
});

test("JWT válido no cookie identifica usuário e perfil", () => {
  const request = fakeRequest({ cookie: `outro=1; ${accessCookie()}` });
  const { response, proceeded } = run(authenticate, request);
  assert.equal(proceeded, true, JSON.stringify(response.body));
  assert.equal(request.auth.role, "garcom");
  assert.equal(request.auth.user.nome, "Bia");
  assert.equal(request.auth.user.id, 7);
  assert.equal(request.auth.sessionId, "3");
});

test("JWT ausente, adulterado, de outro segredo, sem algoritmo ou vencido é recusado com 401", () => {
  const valid = accessCookie().split("=")[1];
  const [header, , signature] = valid.split(".");
  const forgedPayload = Buffer.from(JSON.stringify({ ...jwt.decode(valid), perfil: "admin" })).toString("base64url");
  const cases = {
    ausente: "",
    "Authorization Bearer não vale mais": "",
    adulterado: `gm_access=${header}.${forgedPayload}.${signature}`,
    "outro segredo": `gm_access=${jwt.sign({ perfil: "admin" }, "x".repeat(40), { issuer: "gerenciador-de-mesas", subject: "1" })}`,
    "alg none": `gm_access=${jwt.sign({ perfil: "admin", sub: "1", iss: "gerenciador-de-mesas" }, null, { algorithm: "none" })}`,
    vencido: `gm_access=${jwt.sign({ perfil: "admin", sid: "1" }, getJwtSecret(), { issuer: "gerenciador-de-mesas", subject: "1", expiresIn: -10 })}`
  };
  for (const [name, cookie] of Object.entries(cases)) {
    const headers = name.startsWith("Authorization") ? { Authorization: `Bearer ${valid}` } : {};
    const { response, proceeded } = run(authenticate, fakeRequest({ cookie, headers }));
    assert.equal(proceeded, false, name);
    assert.equal(response.statusCode, 401, name);
  }
});

test("allowRoles só deixa passar os perfis permitidos", () => {
  const allowed = run(allowRoles("admin"), { auth: { role: "admin" } });
  assert.equal(allowed.proceeded, true);
  const denied = run(allowRoles("admin"), { auth: { role: "garcom" } });
  assert.equal(denied.proceeded, false);
  assert.equal(denied.response.statusCode, 403);
});

test("páginas protegidas levam ao login ou à tela do próprio perfil", () => {
  const anonymous = run(requirePage("admin"), fakeRequest({ originalUrl: "/caixa?x=1" }));
  assert.equal(anonymous.response.redirectedTo, "/login?next=%2Fcaixa%3Fx%3D1");

  const wrongRole = run(requirePage("admin"), fakeRequest({ cookie: accessCookie(), originalUrl: "/caixa" }));
  assert.equal(wrongRole.response.redirectedTo, "/garcom");

  const ok = run(requirePage("garcom"), fakeRequest({ cookie: accessCookie(), originalUrl: "/garcom" }));
  assert.equal(ok.proceeded, true);
});

test("escritas vindas de outro site são recusadas (CSRF)", () => {
  const sameOrigin = run(rejectCrossSite, fakeRequest({ method: "POST", headers: { Host: "10.0.0.5:8080", Origin: "http://10.0.0.5:8080" } }));
  assert.equal(sameOrigin.proceeded, true);

  const otherOrigin = run(rejectCrossSite, fakeRequest({ method: "POST", headers: { Host: "10.0.0.5:8080", Origin: "https://evil.example" } }));
  assert.equal(otherOrigin.response.statusCode, 403);

  const crossSiteFetch = run(rejectCrossSite, fakeRequest({ method: "DELETE", headers: { Host: "a", "Sec-Fetch-Site": "cross-site" } }));
  assert.equal(crossSiteFetch.response.statusCode, 403);

  const readOnly = run(rejectCrossSite, fakeRequest({ method: "GET", headers: { Host: "a", Origin: "https://evil.example" } }));
  assert.equal(readOnly.proceeded, true);
});

test("JWT_SECRET curto demais impede o servidor de assinar tokens", () => {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "curto";
  try {
    assert.throws(() => getJwtSecret(), /JWT_SECRET/);
  } finally {
    process.env.JWT_SECRET = previous;
  }
});
