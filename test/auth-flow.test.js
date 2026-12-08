import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, TEST_PASSWORD } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

/** Extrai os cookies de uma resposta no formato do cabeçalho Cookie, com os atributos de cada um. */
function readSetCookies(response) {
  const result = {};
  for (const raw of response.headers.getSetCookie()) {
    const [pair, ...attributes] = raw.split(";").map((part) => part.trim());
    const [name, ...value] = pair.split("=");
    result[name] = { value: value.join("="), attributes: attributes.map((item) => item.toLowerCase()) };
  }
  return result;
}

test("PostgreSQL + login: JWT em cookie seguro, refresh rotativo, logout e gestão de usuários", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);
  const post = (path, body, cookie) => fetch(`${app.baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  // Admin cadastra um garçom.
  const login = `ana_${Date.now()}`;
  const created = await app.json("/usuarios", {
    role: "admin",
    method: "POST",
    body: JSON.stringify({ usuario: login, nome: `Ana ${login}`, perfil: "garcom", senha: "senha-da-ana-1" })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  assert.equal(Object.hasOwn(created.body, "senha_hash"), false);
  const stored = await app.database.query("SELECT senha_hash FROM usuarios WHERE usuario = $1", [login]);
  assert.match(stored.rows[0].senha_hash, /^scrypt\$/);

  const weak = await app.json("/usuarios", {
    role: "admin", method: "POST",
    body: JSON.stringify({ usuario: `${login}x`, nome: "Fraca", perfil: "garcom", senha: "123" })
  });
  assert.equal(weak.response.status, 400);
  const byWaiter = await app.json("/usuarios", { role: "garcom" });
  assert.equal(byWaiter.response.status, 403);

  // Senha errada e usuário inexistente dão a mesma resposta genérica.
  const wrong = await post("/api/auth/login", { usuario: login, senha: "errada-errada" });
  const missing = await post("/api/auth/login", { usuario: "nao_existe_mesmo", senha: "errada-errada" });
  assert.equal(wrong.status, 401);
  assert.equal(missing.status, 401);
  assert.deepEqual(await wrong.json(), await missing.json());

  // Login correto: cookies HttpOnly + SameSite=Strict, refresh restrito a /api/auth.
  const ok = await post("/api/auth/login", { usuario: login.toUpperCase(), senha: "senha-da-ana-1" });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.usuario.perfil, "garcom");
  assert.equal(body.usuario.inicio, "/garcom");
  assert.equal(JSON.stringify(body).includes("eyJ"), false, "o JWT não pode ir no corpo da resposta");
  const cookies = readSetCookies(ok);
  for (const name of ["gm_access", "gm_refresh"]) {
    assert.ok(cookies[name].attributes.includes("httponly"), `${name} precisa ser HttpOnly`);
    assert.ok(cookies[name].attributes.includes("samesite=strict"), `${name} precisa ser SameSite=Strict`);
  }
  assert.ok(cookies.gm_refresh.attributes.includes("path=/api/auth"));
  const access = `gm_access=${cookies.gm_access.value}`;
  const refresh = `gm_refresh=${cookies.gm_refresh.value}`;

  const me = await fetch(`${app.baseUrl}/api/auth/me`, { headers: { Cookie: access } });
  assert.equal((await me.json()).usuario.usuario, login);

  // O pedido do garçom fica no nome do usuário logado, não no que o navegador mandar.
  const order = await fetch(`${app.baseUrl}/api/pedidos`, {
    method: "POST",
    headers: {
      Cookie: access, "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(), "X-Waiter-Nickname": "Outro"
    },
    body: JSON.stringify({ mesa_id: Number(app.mesa.id), garcom_nickname: "Outro", itens: [{ comida_id: app.bebida, quantidade: 1 }] })
  });
  assert.equal(order.status, 201, await order.clone().text());
  const owner = await app.database.query("SELECT garcom_nickname FROM pedidos WHERE id = (SELECT MAX(id) FROM pedidos)");
  assert.equal(owner.rows[0].garcom_nickname, `Ana ${login}`);

  // Refresh gera um par novo e invalida o refresh antigo (rotação).
  const renewed = await post("/api/auth/refresh", undefined, refresh);
  assert.equal(renewed.status, 200);
  const renewedCookies = readSetCookies(renewed);
  assert.notEqual(renewedCookies.gm_refresh.value, cookies.gm_refresh.value);
  const reused = await post("/api/auth/refresh", undefined, refresh);
  assert.equal(reused.status, 401, "refresh token antigo não pode ser reutilizado");

  // Redefinir a senha encerra as sessões do usuário.
  const reset = await app.json(`/usuarios/${created.body.id}/senha`, {
    role: "admin", method: "PUT", body: JSON.stringify({ senha: "nova-senha-da-ana" })
  });
  assert.equal(reset.response.status, 204);
  const afterReset = await post("/api/auth/refresh", undefined, `gm_refresh=${renewedCookies.gm_refresh.value}`);
  assert.equal(afterReset.status, 401);

  // Logout apaga a sessão no banco.
  const second = await post("/api/auth/login", { usuario: login, senha: "nova-senha-da-ana" });
  const secondCookies = readSetCookies(second);
  const cookieHeader = `gm_access=${secondCookies.gm_access.value}; gm_refresh=${secondCookies.gm_refresh.value}`;
  const logout = await post("/api/auth/logout", undefined, cookieHeader);
  assert.equal(logout.status, 204);
  const afterLogout = await post("/api/auth/refresh", undefined, `gm_refresh=${secondCookies.gm_refresh.value}`);
  assert.equal(afterLogout.status, 401);

  // Usuário desativado não entra mais.
  const deactivated = await app.json(`/usuarios/${created.body.id}`, {
    role: "admin", method: "PUT", body: JSON.stringify({ ativo: false })
  });
  assert.equal(deactivated.response.status, 200);
  const blocked = await post("/api/auth/login", { usuario: login, senha: "nova-senha-da-ana" });
  assert.equal(blocked.status, 401);

  // O admin não pode se desativar.
  const me2 = await app.json("/auth/me", { role: "admin" });
  const selfDisable = await app.json(`/usuarios/${me2.body.usuario.id}`, {
    role: "admin", method: "PUT", body: JSON.stringify({ ativo: false })
  });
  assert.equal(selfDisable.response.status, 409);

  // Troca da própria senha exige a senha atual.
  const wrongCurrent = await app.json("/auth/senha", {
    role: "cozinha", method: "PUT", body: JSON.stringify({ senha_atual: "errada", nova_senha: "outra-senha-123" })
  });
  assert.equal(wrongCurrent.response.status, 400);
  const changed = await app.json("/auth/senha", {
    role: "cozinha", method: "PUT", body: JSON.stringify({ senha_atual: TEST_PASSWORD, nova_senha: "outra-senha-123" })
  });
  assert.equal(changed.response.status, 204);

  // Escrita vinda de outro site é recusada.
  const crossSite = await fetch(`${app.baseUrl}/api/mesas`, {
    method: "POST",
    headers: { ...app.token("admin"), "Content-Type": "application/json", Origin: "https://evil.example" },
    body: JSON.stringify({ numero: 123 })
  });
  assert.equal(crossSite.status, 403);
});
