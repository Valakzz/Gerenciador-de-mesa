import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: estoque e cardápio são a mesma lista; preparo define se vai para a cozinha", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;

  // Produtos já existentes no cardápio aparecem no estoque, sem cadastro manual.
  const initial = await app.json("/estoque", { role: "admin" });
  assert.equal(initial.response.status, 200);
  const existing = initial.body.find((item) => Number(item.comida_id) === app.comida);
  assert.ok(existing, "produto do cardápio deve aparecer no estoque");
  assert.equal(existing.no_cardapio, true);
  assert.equal(existing.estoque_baixo, false, "sem mínimo definido não é estoque baixo");
  const again = await app.json("/estoque", { role: "admin" });
  assert.equal(again.body.filter((item) => Number(item.comida_id) === app.comida).length, 1);

  // Categoria nova: só admin; padrão "sem preparo".
  const forbiddenCategory = await app.json("/categorias", {
    role: "garcom", method: "POST", body: JSON.stringify({ nome: `Drinks ${suffix}` })
  });
  assert.equal(forbiddenCategory.response.status, 403);
  const category = await app.json("/categorias", {
    role: "admin", method: "POST", body: JSON.stringify({ nome: `Bebidas ${suffix}`, icone: "🥤", tem_preparo: false })
  });
  assert.equal(category.response.status, 201, JSON.stringify(category.body));
  assert.equal(category.body.entrega_direta, true);
  const duplicate = await app.json("/categorias", {
    role: "admin", method: "POST", body: JSON.stringify({ nome: `bebidas ${suffix}` })
  });
  assert.equal(duplicate.response.status, 409);

  const createProduct = (nome, temPreparo) => app.json("/estoque", {
    role: "admin",
    method: "POST",
    body: JSON.stringify({
      nome, no_cardapio: true, categoria_id: Number(category.body.id), preco: 7.5,
      tem_preparo: temPreparo, quantidade: 10, quantidade_minima: 2, unidade_medida: "unidade"
    })
  });
  const soda = await createProduct(`Refrigerante ${suffix}`, false);
  const juice = await createProduct(`Suco de laranja ${suffix}`, true);
  assert.equal(soda.response.status, 201, JSON.stringify(soda.body));
  assert.equal(juice.response.status, 201, JSON.stringify(juice.body));
  assert.equal(juice.body.tem_preparo, true);
  assert.equal(soda.body.tem_preparo, false);
  assert.equal(Number(juice.body.preco), 7.5);

  const invalidPrice = await app.json("/estoque", {
    role: "admin",
    method: "POST",
    body: JSON.stringify({ nome: `Sem preço ${suffix}`, no_cardapio: true, categoria_id: Number(category.body.id), tem_preparo: true })
  });
  assert.equal(invalidPrice.response.status, 400);

  // Aparece no cardápio usado pelo garçom/gerenciador e no cardápio público (sem token).
  const food = await app.json("/food", { role: "garcom" });
  assert.ok(food.body.some((item) => Number(item.id) === Number(juice.body.comida_id)));
  const publicMenu = await fetch(`${app.baseUrl}/api/publico/cardapio`);
  assert.equal(publicMenu.status, 200);
  const publicBody = await publicMenu.json();
  const publicCategory = publicBody.categorias.find((entry) => Number(entry.id) === Number(category.body.id));
  assert.ok(publicCategory.itens.some((item) => item.nome === `Suco de laranja ${suffix}` && item.preco === 7.5));
  assert.equal(Object.hasOwn(publicCategory.itens[0], "entrega_direta"), false);
  const publicPage = await fetch(`${app.baseUrl}/cardapio`);
  assert.equal(publicPage.status, 200);

  // Suco (com preparo) vai para a cozinha; refrigerante (sem preparo) já sai entregue.
  const order = await app.json("/pedidos", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({
      mesa_id: Number(app.mesaCancelamento.id),
      itens: [
        { comida_id: Number(juice.body.comida_id), quantidade: 1 },
        { comida_id: Number(soda.body.comida_id), quantidade: 1 }
      ]
    })
  });
  assert.equal(order.response.status, 201, JSON.stringify(order.body));
  const statusOf = (id) => order.body.pedidos.find((item) => Number(item.comida_id) === Number(id)).status;
  assert.equal(statusOf(juice.body.comida_id), "pendente");
  assert.equal(statusOf(soda.body.comida_id), "entregue");

  // Edição altera o produto do cardápio (nome, preço, preparo).
  const updated = await app.json(`/estoque/${juice.body.id}`, {
    role: "admin",
    method: "PUT",
    body: JSON.stringify({
      nome: `Suco de uva ${suffix}`, preco: 9, categoria_id: Number(category.body.id), tem_preparo: false,
      unidade_medida: "copo", quantidade_minima: 1, descricao: "Natural"
    })
  });
  assert.equal(updated.response.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.nome, `Suco de uva ${suffix}`);
  assert.equal(updated.body.tem_preparo, false);
  const product = await app.database.query("SELECT nome, preco, entrega_direta, descricao FROM comidas WHERE id = $1", [juice.body.comida_id]);
  assert.deepEqual({ ...product.rows[0], preco: Number(product.rows[0].preco) },
    { nome: `Suco de uva ${suffix}`, preco: 9, entrega_direta: true, descricao: "Natural" });

  // Remover do estoque tira o produto do cardápio.
  const removed = await app.json(`/estoque/${soda.body.id}/inativar`, { role: "admin", method: "POST" });
  assert.equal(removed.response.status, 200);
  const foodAfter = await app.json("/food", { role: "garcom" });
  assert.ok(!foodAfter.body.some((item) => Number(item.id) === Number(soda.body.comida_id)));
  const stockAfter = await app.json("/estoque", { role: "admin" });
  assert.ok(!stockAfter.body.some((item) => Number(item.comida_id) === Number(soda.body.comida_id)));

  // Insumo continua possível e não vai para o cardápio.
  const supply = await app.json("/estoque", {
    role: "admin",
    method: "POST",
    body: JSON.stringify({ nome: `Farinha ${suffix}`, unidade_medida: "kg", quantidade: 5, categoria: "Mercearia" })
  });
  assert.equal(supply.response.status, 201, JSON.stringify(supply.body));
  assert.equal(supply.body.no_cardapio, false);
  assert.equal(supply.body.comida_id, null);
});
