import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

test("PostgreSQL + web API: pedido desconta estoque, bloqueia sem saldo, devolve no cancelamento", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const category = await app.json("/categorias", {
    role: "admin", method: "POST", body: JSON.stringify({ nome: `Cervejas ${suffix}`, tem_preparo: false })
  });
  const createProduct = (nome, extra) => app.json("/estoque", {
    role: "admin",
    method: "POST",
    body: JSON.stringify({
      nome, no_cardapio: true, categoria_id: Number(category.body.id), preco: 10, tem_preparo: false, ...extra
    })
  });
  const beer = await createProduct(`Cerveja ${suffix}`, { quantidade: 2 });
  const unlimited = await createProduct(`Água ${suffix}`, { quantidade: 0, controla_estoque: false });
  assert.equal(beer.response.status, 201, JSON.stringify(beer.body));
  assert.equal(beer.body.controla_estoque, true, "produto novo controla estoque por padrão");
  assert.equal(unlimited.body.controla_estoque, false);

  const foodOf = async (comidaId) => (await app.json("/food", { role: "garcom" })).body
    .find((item) => Number(item.id) === Number(comidaId));
  assert.deepEqual(
    (({ disponivel, estoque_disponivel }) => ({ disponivel, estoque_disponivel }))(await foodOf(beer.body.comida_id)),
    { disponivel: true, estoque_disponivel: 2 }
  );
  assert.equal((await foodOf(unlimited.body.comida_id)).disponivel, true, "sem controle nunca fica indisponível");

  const order = (itens, mesa = app.mesa) => app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey(), "X-Waiter-Nickname": "Nina" },
    body: JSON.stringify({ mesa_id: Number(mesa.id), garcom_nickname: "Nina", itens })
  });
  const tooMany = await order([{ comida_id: Number(beer.body.comida_id), quantidade: 3 }]);
  assert.equal(tooMany.response.status, 409);
  assert.match(tooMany.body.error, /Estoque insuficiente/);

  const ok = await order([
    { comida_id: Number(beer.body.comida_id), quantidade: 2 },
    { comida_id: Number(unlimited.body.comida_id), quantidade: 5 }
  ]);
  assert.equal(ok.response.status, 201, JSON.stringify(ok.body));
  const beerFood = await foodOf(beer.body.comida_id);
  assert.equal(beerFood.estoque_disponivel, 0);
  assert.equal(beerFood.disponivel, false);
  const publicMenu = await (await fetch(`${app.baseUrl}/api/publico/cardapio`)).json();
  const publicBeer = publicMenu.categorias.flatMap((entry) => entry.itens)
    .find((item) => Number(item.id) === Number(beer.body.comida_id));
  assert.equal(publicBeer.disponivel, false);

  const soldOut = await order([{ comida_id: Number(beer.body.comida_id), quantidade: 1 }]);
  assert.equal(soldOut.response.status, 409);
  assert.match(soldOut.body.error, /indisponível/);

  // Cancelar uma unidade devolve ao estoque; o histórico mostra saída do pedido e a devolução.
  const beerLine = ok.body.pedidos.find((item) => Number(item.comida_id) === Number(beer.body.comida_id));
  const cancel = await app.json(`/pedidos/${beerLine.id}`, {
    role: "admin", method: "DELETE", body: JSON.stringify({ quantidade: 1 })
  });
  assert.equal(cancel.response.status, 200, JSON.stringify(cancel.body));
  assert.equal((await foodOf(beer.body.comida_id)).estoque_disponivel, 1);
  const history = await app.json(`/estoque/${beer.body.id}/movimentacoes`, { role: "admin" });
  assert.deepEqual(history.body.map((entry) => [entry.tipo, Number(entry.quantidade)]), [["entrada", 1], ["saida", 2]]);
  assert.match(history.body[1].usuario, /^pedido #\d+ \(Nina\)$/);

  // Desligar o controle libera o produto mesmo sem saldo.
  const disable = await app.json(`/estoque/${beer.body.id}`, {
    role: "admin",
    method: "PUT",
    body: JSON.stringify({
      nome: `Cerveja ${suffix}`, preco: 10, categoria_id: Number(category.body.id), tem_preparo: false,
      unidade_medida: "unidade", quantidade_minima: 0, controla_estoque: false
    })
  });
  assert.equal(disable.response.status, 200, JSON.stringify(disable.body));
  assert.equal(disable.body.controla_estoque, false);
  assert.equal((await foodOf(beer.body.comida_id)).estoque_disponivel, null);

  // Mesa impressa volta a "ocupada" quando chega um pedido novo.
  const mesaId = Number(app.mesa.id);
  const openItems = (await app.json(`/pedidos/${mesaId}`, { role: "admin" })).body;
  const printed = await app.json(`/mesas/${mesaId}/impressao`, {
    role: "admin", method: "POST", body: JSON.stringify({ item_ids: openItems.map((item) => Number(item.id)) })
  });
  assert.equal(printed.response.status, 200, JSON.stringify(printed.body));
  const stateOf = async () => (await app.json("/mesas", { role: "admin" })).body.find((mesa) => Number(mesa.id) === mesaId);
  assert.equal((await stateOf()).estado_visual, "fechamento_pendente");
  await new Promise((resolve) => setTimeout(resolve, 20));
  const afterPrint = await order([{ comida_id: Number(unlimited.body.comida_id), quantidade: 1 }]);
  assert.equal(afterPrint.response.status, 201);
  const state = await stateOf();
  assert.equal(state.estado_visual, "ocupada");
  assert.equal(state.conta_impressa, false);
});
