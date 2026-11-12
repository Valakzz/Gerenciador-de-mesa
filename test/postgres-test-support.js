import assert             from "node:assert/strict";
import { readFile }       from "node:fs/promises";
import { fileURLToPath }  from "node:url";
import path               from "node:path";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schemaPath = path.join(projectRoot, "database", "schema.sql");
const migrationPath = path.join(projectRoot, "database", "garcom-nickname-migration.sql");
const mesaStatusMigrationPath = path.join(projectRoot, "database", "mesa-status-e-troco-migration.sql");
const orderNotificationsMigrationPath = path.join(projectRoot, "database", "pedidos-notificacoes.sql");
const stockMigrationPath = path.join(projectRoot, "database", "estoque-migration.sql");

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
  process.env.GARCOM_TOKEN = "integration-garcom-token";
  process.env.COZINHA_TOKEN = "integration-cozinha-token";
  process.env.CAIXA_TOKEN = "legacy-caixa-token";
  process.env.ADMIN_TOKEN = "integration-admin-token";
  process.env.GERENCIA_TOKEN = "legacy-gerencia-token";

  const [{ database }, { server }] = await Promise.all([
    import("../src/config/database.js"),
    import("../index.js")
  ]);
  const schema = await readFile(schemaPath, "utf8");
  await database.query(schema);
  const migration = await readFile(migrationPath, "utf8");
  await database.query(migration);
  const mesaStatusMigration = await readFile(mesaStatusMigrationPath, "utf8");
  await database.query(mesaStatusMigration);
  const orderNotificationsMigration = await readFile(orderNotificationsMigrationPath, "utf8");
  await database.query(orderNotificationsMigration);
  const stockMigration = await readFile(stockMigrationPath, "utf8");
  await database.query(stockMigration);

  const suffix = `${Date.now()}_${process.pid}_${Math.floor(Math.random() * 100000)}`;
  const category = await database.query(
    "INSERT INTO categorias (nome, ordem) VALUES ($1, 1) RETURNING id",
    [`Integração ${suffix}`]
  );
  const beverageCategory = await database.query(
    "INSERT INTO categorias (nome, ordem) VALUES ($1, 2) RETURNING id",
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
    await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
    await database.end();
  };
  const token = (role) => ({ Authorization: `Bearer integration-${role}-token` });
  const json = async (pathName, { role, ...options } = {}) => {
    const headers = new Headers(options?.headers || {});
    if (role) headers.set("Authorization", `Bearer integration-${role}-token`);
    if (options?.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const response = await fetch(`${baseUrl}${pathName}`, { ...options, headers });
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
    mesa: table.rows[0],
    mesaCancelamento: table2.rows[0],
    comida: Number(product.rows[0].id),
    bebida: Number(product2.rows[0].id)
  };
}

export function idempotencyKey() {
  return globalThis.crypto.randomUUID();
}
