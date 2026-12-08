import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { runMigrations } from "../src/db/migrate.js";

export const TEST_PASSWORD = "senha-de-integracao-123";

export function assertIsolatedTestDatabaseUrl() {
  const rawUrl = process.env.TEST_DATABASE_URL;
  assert.ok(rawUrl, "Defina TEST_DATABASE_URL para uma base PostgreSQL descartável");
  const url = new URL(rawUrl);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  assert.match(databaseName, /^(gerenciador_mesas_test|gm_test)(_|$)/,
    "A base de teste deve ter nome iniciado por gerenciador_mesas_test_ ou gm_test_");
  assert.ok(["postgres:", "postgresql:"].includes(url.protocol), "TEST_DATABASE_URL deve apontar para PostgreSQL");
}

export async function createTestApp() {
  assertIsolatedTestDatabaseUrl();
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = "integration-jwt-secret-com-mais-de-32-caracteres";
  process.env.LOGIN_FAILURES_PER_15_MIN = "1000";
  // Fotos enviadas nos testes vão para uma pasta temporária, nunca para uploads/ do projeto.
  process.env.UPLOADS_DIR ||= path.join(os.tmpdir(), `gm-test-uploads-${process.pid}`);

  const [{ database }, { server }] = await Promise.all([
    import("../src/config/database.js"),
    import("../index.js")
  ]);
  await runMigrations(database);

  const suffix = `${Date.now()}_${process.pid}_${Math.floor(Math.random() * 100000)}`;
  const category = await database.query(
    "INSERT INTO categorias (nome, ordem) VALUES ($1, 1) RETURNING id",
    [`Integração ${suffix}`]
  );
  const beverageCategory = await database.query(
    "INSERT INTO categorias (nome, ordem, entrega_direta) VALUES ($1, 2, TRUE) RETURNING id",
    [`Refrigerantes integração ${suffix}`]
  );
  const product = await database.query(`
    INSERT INTO comidas (categoria_id, nome, preco, ativa)
    VALUES ($1, $2, 18.50, TRUE) RETURNING id
  `, [category.rows[0].id, `Prato integração ${suffix}`]);
  const product2 = await database.query(`
    INSERT INTO comidas (categoria_id, nome, preco, ativa)
    VALUES ($1, $2, 5.75, TRUE) RETURNING id
  `, [beverageCategory.rows[0].id, `Bebida integração ${suffix}`]);
  const table = await database.query(
    "INSERT INTO mesas (numero) VALUES ($1) RETURNING id, numero, status",
    [1000000 + Math.floor(Math.random() * 1000000000)]
  );
  const table2 = await database.query(
    "INSERT INTO mesas (numero) VALUES ($1) RETURNING id, numero, status",
    [1000000 + Math.floor(Math.random() * 1000000000)]
  );
  const listener = await new Promise((resolve, reject) => {
    const httpServer = server.listen(0, "127.0.0.1", () => resolve(httpServer));
    httpServer.once("error", reject);
  });
  const baseUrl = `http://127.0.0.1:${listener.address().port}`;
  const close = async () => {
    const closed = new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
    listener.closeAllConnections();
    await closed;
    await database.end();
  };
  // Usuários reais, logados pela API: cada perfil (e cada garçom) tem a própria sessão.
  const { hashPassword } = await import("../src/lib/password.js");
  const passwordHash = await hashPassword(TEST_PASSWORD);
  const cookies = new Map();
  const loginAs = async (perfil, nome) => {
    const key = `${perfil}:${nome}`;
    if (cookies.has(key)) return cookies.get(key);
    const usuario = `t_${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
    await database.query(`
      INSERT INTO usuarios (usuario, nome, senha_hash, perfil) VALUES ($1, $2, $3, $4)
      ON CONFLICT (usuario) DO UPDATE SET senha_hash = EXCLUDED.senha_hash, ativo = TRUE
    `, [usuario, nome, passwordHash, perfil]);
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario, senha: TEST_PASSWORD })
    });
    assert.equal(response.status, 200, `login de teste falhou para ${key}`);
    const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    cookies.set(key, cookie);
    return cookie;
  };
  const defaultNames = { garcom: "Garçom Integração", cozinha: "Cozinha Integração", admin: "Admin Integração" };
  for (const perfil of Object.keys(defaultNames)) await loginAs(perfil, defaultNames[perfil]);
  const token = (role) => ({ Cookie: cookies.get(`${role}:${defaultNames[role]}`) });
  const json = async (pathName, { role, ...options } = {}) => {
    const headers = new Headers(options?.headers || {});
    if (role) {
      // O garçom é identificado pelo usuário logado. Os testes antigos indicavam o garçom pelo
      // cabeçalho X-Waiter-Nickname (ou pelo corpo): aqui isso vira "logar como aquele garçom".
      let nome = defaultNames[role];
      if (role === "garcom") {
        let bodyNickname = null;
        try { bodyNickname = JSON.parse(options.body || "{}").garcom_nickname; } catch { bodyNickname = null; }
        nome = headers.get("X-Waiter-Nickname") || bodyNickname || nome;
      }
      headers.set("Cookie", await loginAs(role, nome));
    }
    if (options?.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const url = pathName.startsWith("/api/") || !pathName.startsWith("/") ? pathName : `/api${pathName}`;
    const response = await fetch(`${baseUrl}${url}`, { ...options, headers });
    const body = response.headers.get("content-type")?.includes("application/json")
      ? await response.json()
      : await response.text();
    return { response, body };
  };
  return {
    database,
    server,
    baseUrl,
    close,
    json,
    token,
    loginAs,
    mesa: table.rows[0],
    mesaCancelamento: table2.rows[0],
    comida: Number(product.rows[0].id),
    bebida: Number(product2.rows[0].id)
  };
}

export function idempotencyKey() {
  return globalThis.crypto.randomUUID();
}
