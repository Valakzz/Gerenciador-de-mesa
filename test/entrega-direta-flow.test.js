import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL: entrega direta vem do cadastro, não de adivinhação pelo nome", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;

  // Antes, "Picanha na chapa" contém "cha" e era tratada como bebida (ia direto para "entregue").
  const grill = await app.database.query("INSERT INTO categorias (nome, ordem) VALUES ($1, 9) RETURNING id", [`Grelhados ${suffix}`]);
  const dish = await app.database.query(
    "INSERT INTO comidas (categoria_id, nome, preco) VALUES ($1, $2, 59.90) RETURNING id",
    [grill.rows[0].id, `Picanha na chapa ${suffix}`]
  );
  const bottledWater = await app.database.query(
    "INSERT INTO comidas (categoria_id, nome, preco, entrega_direta) VALUES ($1, $2, 4.00, TRUE) RETURNING id",
    [grill.rows[0].id, `Água da casa ${suffix}`]
  );
  const created = await app.json("/pedidos", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesaCancelamento.id),
      itens: [
        { comida_id: Number(dish.rows[0].id), quantidade: 1 },
        { comida_id: Number(bottledWater.rows[0].id), quantidade: 1 }
      ]
    })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  const statusOf = (id) => created.body.pedidos.find((item) => Number(item.comida_id) === Number(id)).status;
  assert.equal(statusOf(dish.rows[0].id), "pendente");
  assert.equal(statusOf(bottledWater.rows[0].id), "entregue");

  // A expressão usada no preenchimento inicial da migration 008 respeita palavras inteiras.
  const pattern = "\\m(bebidas?|refrigerantes?|drinks?|drinques?|sucos?|sumos?|[áa]guas?|cervejas?|chopps?|chopes?|vinhos?|destilados?|coquetel|coquet[ée]is|caf[ée]s?|ch[áa]s?|milk ?shakes?|vitaminas?|limonadas?|energ[ée]ticos?|n[ãa]o alco[óo]lic[oa]s?)\\M";
  const matches = await app.database.query(`
    SELECT nome, nome ~* $1 AS bebida
    FROM unnest(ARRAY['Bebidas', 'Refrigerantes', 'Sucos naturais', 'Chás e cafés', 'Lanches', 'Salsichas', 'Chapa quente', 'Bolachas']) AS nome
  `, [pattern]);
  assert.deepEqual(Object.fromEntries(matches.rows.map((row) => [row.nome, row.bebida])), {
    Bebidas: true,
    Refrigerantes: true,
    "Sucos naturais": true,
    "Chás e cafés": true,
    Lanches: false,
    Salsichas: false,
    "Chapa quente": false,
    Bolachas: false
  });
});
