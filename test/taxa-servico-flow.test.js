import test from "node:test";
import assert from "node:assert/strict";
import { createTestApp, idempotencyKey } from "./postgres-test-support.js";

const skip = !process.env.TEST_DATABASE_URL;

async function order(app, mesaId, itens) {
  const created = await app.json("/pedidos", {
    role: "garcom",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify({ mesa_id: Number(mesaId), garcom_nickname: "Leo", itens })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  return created.body;
}

async function close(app, body) {
  return app.json("/pedidos/fechar", {
    role: "admin",
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey() },
    body: JSON.stringify(body)
  });
}

test("PostgreSQL + web API: taxa de serviço de 10% opcional e conta com pagamento parcial", { skip }, async (t) => {
  const app = await createTestApp();
  t.after(app.close);
  const mesaId = Number(app.mesa.id);
  const created = await order(app, mesaId, [{ comida_id: app.bebida, quantidade: 4 }]);
  const drink = created.pedidos[0];
  const reportBefore = await app.json("/caixa/relatorio", { role: "admin" });

  // 2 bebidas = 11,50 · desconto 1,50 · 10% de 10,00 = 1,00 · total 11,00
  const withFee = await close(app, {
    mesa_id: mesaId, item_ids: [Number(drink.id)], item_quantities: { [drink.id]: 2 },
    desconto: 1.5, taxa_servico: true, pagamentos: [{ forma_pagamento: "dinheiro", valor: 11, valor_recebido: 20 }]
  });
  assert.equal(withFee.response.status, 201, JSON.stringify(withFee.body));
  assert.equal(withFee.body.taxa_servico, 1);
  assert.equal(withFee.body.total, 11);
  assert.equal(withFee.body.closed, false);

  const detail = await app.json(`/caixa/contas/${mesaId}`, { role: "admin" });
  assert.equal(detail.body.consumo_total, 23, "valor cheio da conta");
  assert.equal(detail.body.subtotal_aberto, 11.5);
  assert.equal(detail.body.total_pago_parcial, 11);
  assert.equal(detail.body.pagamentos_parciais.length, 1);
  assert.deepEqual(detail.body.pagamentos_parciais[0].itens.map((item) => item.quantidade), [2]);
  const accounts = await app.json("/caixa/contas", { role: "admin" });
  assert.equal(accounts.body.find((entry) => Number(entry.mesa_id) === mesaId).total_pago_parcial, 11);

  const midReport = await app.json("/caixa/relatorio", { role: "admin" });
  assert.equal(midReport.body.total_geral, reportBefore.body.total_geral);
  assert.equal(midReport.body.total_taxa_servico, reportBefore.body.total_taxa_servico);

  // Sem 10%: o total é só o subtotal.
  const wrongTotal = await close(app, { mesa_id: mesaId, taxa_servico: false, pagamentos: [{ forma_pagamento: "pix", valor: 12.65 }] });
  assert.equal(wrongTotal.response.status, 400);
  assert.equal((await close(app, { mesa_id: mesaId, taxa_servico: "talvez", pagamentos: [{ forma_pagamento: "pix", valor: 11.5 }] })).response.status, 400);
  const noFee = await close(app, { mesa_id: mesaId, taxa_servico: false, pagamentos: [{ forma_pagamento: "pix", valor: 11.5 }] });
  assert.equal(noFee.response.status, 201, JSON.stringify(noFee.body));
  assert.equal(noFee.body.taxa_servico, 0);
  assert.equal(noFee.body.closed, true);

  const report = await app.json("/caixa/relatorio", { role: "admin" });
  const account = report.body.fechamentos.find((entry) => Number(entry.id) === Number(noFee.body.historico.id));
  assert.equal(account.partes, 2);
  assert.equal(account.subtotal, 23);
  assert.equal(account.desconto, 1.5);
  assert.equal(account.taxa_servico, 1);
  assert.equal(account.total, 22.5);
  assert.ok(Math.abs(report.body.total_taxa_servico - reportBefore.body.total_taxa_servico - 1) < 0.001);
  assert.ok(Math.abs(report.body.total_geral - reportBefore.body.total_geral - 22.5) < 0.001);
  const stored = await app.database.query("SELECT taxa_servico, total FROM historico_pedidos WHERE id = $1", [withFee.body.historico.id]);
  assert.equal(Number(stored.rows[0].taxa_servico), 1);
});
