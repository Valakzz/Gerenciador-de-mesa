const MANAGER_CASHIER_API_URL = window.AppUtils.API_BASE_URL;
const MANAGER_CASHIER_PAYMENT_LABELS = {
  dinheiro: 'Dinheiro',
  cartao_debito: 'Cartão de débito',
  cartao_credito: 'Cartão de crédito',
  pix: 'Pix'
};

let managerCheckoutMesaId = null;
let managerCheckoutDetail = null;
let managerCheckoutPending = null;
let managerCheckoutSubmitting = false;
let managerCheckoutSelectedItemIds = new Set();
let managerCheckoutSelectedItemQuantities = new Map();
let managerCheckoutChargeFee = true;

const escapeManagerCashierHtml = window.AppUtils.escapeHtml;
const formatManagerCashierMoney = window.AppUtils.formatMoney;

function managerPaymentRowHtml(payment = { forma_pagamento: 'dinheiro', valor: '' }) {
  const isCash = payment.forma_pagamento === 'dinheiro';
  return `
    <div class="manager-payment-row">
      <label>Forma de pagamento
        <select data-payment-method required>
          ${Object.entries(MANAGER_CASHIER_PAYMENT_LABELS).map(([value, label]) => `<option value="${value}" ${payment.forma_pagamento === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </label>
      <label>Valor aplicado à conta (R$)
        <input data-payment-amount type="text" inputmode="decimal" placeholder="0,00" value="${escapeManagerCashierHtml(payment.valor ?? '')}" required>
      </label>
      <label class="manager-cash-received-field" ${isCash ? '' : 'hidden'}>Valor recebido em dinheiro (R$)
        <input data-cash-received type="text" inputmode="decimal" placeholder="0,00" value="${escapeManagerCashierHtml(payment.valor_recebido ?? payment.valor ?? '')}" ${isCash ? 'required' : ''}>
        <span class="manager-cash-change" data-cash-change aria-live="polite"></span>
      </label>
      <button class="manager-payment-remove" type="button" data-remove-payment aria-label="Excluir esta forma de pagamento" title="Excluir esta forma de pagamento">×</button>
    </div>
  `;
}

/** O × só aparece quando há mais de uma forma de pagamento. */
function updateManagerPaymentRemoveButtons() {
  const rows = [...document.querySelectorAll('#managerPaymentRows .manager-payment-row')];
  rows.forEach((row) => {
    row.querySelector('[data-remove-payment]').hidden = rows.length <= 1;
  });
}

/** Conta da seleção: subtotal, desconto, 10% (se ligado) e total a pagar, em centavos. */
function managerSelectedBill() {
  return window.Bill.compute({
    subtotalCents: Math.round(managerSelectedSubtotal() * 100),
    discountCents: managerCurrencyCents(document.getElementById('managerDiscount')?.value || '0') || 0,
    chargeFee: managerCheckoutChargeFee
  });
}

function managerBillLinesHtml() {
  const bill = managerSelectedBill();
  const fee = window.Bill.FEE_PERCENT;
  return window.Bill.linesHtml([
    { label: 'Subtotal dos itens selecionados', cents: bill.subtotalCents },
    ...(bill.discountCents ? [{ label: 'Desconto', cents: bill.discountCents, prefix: '−', kind: 'muted' }] : []),
    { label: managerCheckoutChargeFee ? `Serviço (${fee}%)` : `Serviço (${fee}%) · não cobrado`, cents: bill.feeCents, kind: 'muted' },
    { label: 'Total a pagar', cents: bill.totalCents, kind: 'total' }
  ]);
}

function managerAccountSummaryHtml(detail) {
  const paidCents = Math.round(Number(detail.total_pago_parcial || 0) * 100);
  if (!paidCents) return '';
  return `
    ${window.Bill.partialsHtml(detail.pagamentos_parciais)}
    ${window.Bill.linesHtml([
      { label: 'Consumo total da mesa', cents: Math.round(Number(detail.consumo_total) * 100) },
      { label: 'Já pago', cents: paidCents, kind: 'paid', prefix: '−' },
      { label: 'Restante (sem 10%)', cents: Math.round(Number(detail.subtotal_aberto) * 100), kind: 'total' }
    ])}`;
}

function managerCheckoutStorageKey(mesaId) {
  return `pending-close:${mesaId}`;
}

function renderManagerCheckoutMessage(text, type = '') {
  const message = document.getElementById('managerCheckoutMessage');
  if (!message) return;
  message.textContent = text;
  message.className = `notice ${type}`.trim();
  message.hidden = !text;
}

function renderManagerCheckout() {
  const panel = document.getElementById('painel');
  const detail = managerCheckoutDetail;
  const locked = managerCheckoutSubmitting || Boolean(managerCheckoutPending);
  const openItemIds = new Set((detail?.itens || []).map((item) => Number(item.pedido_item_id)));
  if (managerCheckoutPending?.body.item_ids?.some((id) => !openItemIds.has(Number(id)))) {
    panel.innerHTML = `
      <section class="manager-checkout">
        <div class="notice">Há um fechamento sem confirmação. Recupere o resultado usando a mesma chave para evitar duplicar o pagamento.</div>
        <button class="btn-acao btn-fechar" id="managerRetryClose" type="button">Recuperar confirmação do fechamento</button>
      </section>
    `;
    document.getElementById('managerRetryClose').addEventListener('click', () => {
      submitManagerCheckout({ preventDefault() {} });
    });
    return;
  }
  const payments = managerCheckoutPending?.body.pagamentos?.length
    ? managerCheckoutPending.body.pagamentos
    : [{ forma_pagamento: 'dinheiro', valor: '' }];

  panel.innerHTML = `
    <section class="manager-checkout">
      <div class="manager-checkout-header">
        <h2>Caixa · Mesa ${escapeManagerCashierHtml(detail.mesa.numero)}</h2>
        <button class="secondary btn-voltar" id="managerCheckoutBack" type="button">← Voltar à mesa</button>
      </div>
      <div class="manager-checkout-items">
        ${detail.itens.map((item) => `
          <div class="manager-checkout-item">
            <input type="checkbox" data-checkout-item="${Number(item.pedido_item_id)}" ${managerCheckoutSelectedItemIds.has(Number(item.pedido_item_id)) ? 'checked' : ''} ${locked ? 'disabled' : ''} aria-label="Selecionar ${escapeManagerCashierHtml(item.produto)}">
            <div>
              <strong>${escapeManagerCashierHtml(item.quantidade)} × ${escapeManagerCashierHtml(item.produto)}</strong>
              <div class="manager-checkout-muted">Unitário: ${formatManagerCashierMoney(item.preco_unitario)}${item.observacao ? ` · ${escapeManagerCashierHtml(item.observacao)}` : ''}</div>
              ${Number(item.quantidade_paga) ? `<div class="manager-checkout-muted">${Number(item.quantidade_paga)} unidade(s) já paga(s)</div>` : ''}
              <div class="manager-checkout-muted">Status: ${escapeManagerCashierHtml(item.status)}</div>
            </div>
            <strong>${formatManagerCashierMoney(item.subtotal)}</strong>
            <label>Unidades
              <input type="number" data-checkout-quantity="${Number(item.pedido_item_id)}" min="0" max="${Number(item.quantidade)}" step="1" value="${Number(managerCheckoutSelectedItemQuantities.get(Number(item.pedido_item_id)) || 0)}" ${locked ? 'disabled' : ''} aria-label="Unidades de ${escapeManagerCashierHtml(item.produto)} para fechar">
            </label>
          </div>
        `).join('')}
      </div>
      <label class="selecionar-todos-itens"><input id="managerSelectAll" type="checkbox" ${managerCheckoutSelectedItemIds.size === detail.itens.length ? 'checked' : ''} ${locked ? 'disabled' : ''}> Selecionar todos</label>
      ${managerAccountSummaryHtml(detail)}
      ${window.Bill.feeSwitchHtml('managerServiceFee', managerCheckoutChargeFee, locked)}
      <div id="managerBillLines">${managerBillLinesHtml()}</div>
      <div id="managerAccountSplit"></div>
      <div id="managerSelectionNotice" class="notice error" hidden></div>
      <form id="managerCheckoutForm">
        <fieldset ${locked ? 'disabled' : ''}>
          <legend>Pagamentos declarados</legend>
          <div id="managerPaymentRows">
            ${payments.map((payment) => managerPaymentRowHtml(payment)).join('')}
          </div>
          <button class="secondary" id="managerAddPayment" type="button">Adicionar pagamento</button>
          <label class="manager-discount">Desconto (R$)
            <input id="managerDiscount" type="text" inputmode="decimal" placeholder="0,00" value="${escapeManagerCashierHtml(managerCheckoutPending?.body.desconto ?? 0)}">
          </label>
        </fieldset>
        ${managerCheckoutPending ? '<div class="notice">Existe um fechamento sem confirmação. Reenvie sem alterar os dados; a chave evita duplicação.</div>' : ''}
        <div id="managerCheckoutMessage" class="notice" role="status" hidden></div>
        <button class="primary btn-acao btn-fechar manager-checkout-submit" type="submit" ${managerCheckoutSubmitting || !managerCanCloseSelection() ? 'disabled' : ''}>
          ${managerCheckoutPending ? 'Confirmar fechamento com segurança' : 'Registrar pagamento dos itens selecionados'}
        </button>
      </form>
    </section>
  `;

  window.renderAccountSplitCalculator(managerSelectedBill().totalCents / 100, 'managerAccountSplit');
  document.getElementById('managerServiceFee').addEventListener('change', (event) => {
    managerCheckoutChargeFee = event.currentTarget.checked;
    updateManagerCheckoutSelection();
  });

  document.getElementById('managerCheckoutBack').addEventListener('click', () => {
    const table = document.querySelector(`#mesas [data-id="${managerCheckoutMesaId}"]`);
    if (table) window.abrirMesa(table);
  });
  document.getElementById('managerCheckoutForm').addEventListener('submit', submitManagerCheckout);
  document.getElementById('managerSelectAll').addEventListener('change', (event) => {
    managerCheckoutSelectedItemIds = event.currentTarget.checked
      ? new Set(detail.itens.map((item) => Number(item.pedido_item_id)))
      : new Set();
    managerCheckoutSelectedItemQuantities = new Map(detail.itens.map((item) =>
      [Number(item.pedido_item_id), event.currentTarget.checked ? Number(item.quantidade) : 0]));
    panel.querySelectorAll('[data-checkout-item]').forEach((checkbox) => {
      checkbox.checked = event.currentTarget.checked;
    });
    panel.querySelectorAll('[data-checkout-quantity]').forEach((input) => {
      input.value = event.currentTarget.checked ? input.max : '0';
    });
    updateManagerCheckoutSelection();
  });
  panel.querySelectorAll('[data-checkout-item]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      const id = Number(checkbox.dataset.checkoutItem);
      const item = detail.itens.find((entry) => Number(entry.pedido_item_id) === id);
      const quantity = checkbox.checked ? Number(item.quantidade) : 0;
      managerCheckoutSelectedItemQuantities.set(id, quantity);
      panel.querySelector(`[data-checkout-quantity="${id}"]`).value = String(quantity);
      if (quantity > 0) managerCheckoutSelectedItemIds.add(id);
      else managerCheckoutSelectedItemIds.delete(id);
      const selectAll = document.getElementById('managerSelectAll');
      selectAll.checked = managerCheckoutSelectedItemIds.size === detail.itens.length;
      selectAll.indeterminate = managerCheckoutSelectedItemIds.size > 0 && !selectAll.checked;
      updateManagerCheckoutSelection();
    });
    panel.querySelectorAll('[data-checkout-quantity]').forEach((input) => {
      input.addEventListener('input', () => {
        const id = Number(input.dataset.checkoutQuantity);
        const item = detail.itens.find((entry) => Number(entry.pedido_item_id) === id);
        const quantity = Number(input.value);
        if (!Number.isInteger(quantity) || quantity < 0 || quantity > Number(item.quantidade)) {
          managerCheckoutSelectedItemQuantities.set(id, 0);
          managerCheckoutSelectedItemIds.delete(id);
        } else {
          managerCheckoutSelectedItemQuantities.set(id, quantity);
          if (quantity > 0) managerCheckoutSelectedItemIds.add(id);
          else managerCheckoutSelectedItemIds.delete(id);
        }
        panel.querySelector(`[data-checkout-item="${id}"]`).checked = quantity > 0;
        updateManagerCheckoutSelection();
      });
    });
  });
  document.getElementById('managerAddPayment').addEventListener('click', () => {
    if (locked) return;
    const wrapper = document.createElement('div');
    wrapper.innerHTML = managerPaymentRowHtml().trim();
    const row = wrapper.firstElementChild;
    document.getElementById('managerPaymentRows').append(row);
    bindManagerPaymentRow(row);
    updateManagerPaymentRemoveButtons();
    updateManagerCheckoutSelection();
  });
  document.getElementById('managerPaymentRows').addEventListener('click', (event) => {
    const remove = event.target.closest('[data-remove-payment]');
    if (!remove || locked) return;
    const rows = document.querySelectorAll('#managerPaymentRows .manager-payment-row');
    if (rows.length <= 1) return;
    remove.closest('.manager-payment-row').remove();
    // Com uma forma só, o valor volta a ser preenchido automaticamente com o total.
    const remaining = [...document.querySelectorAll('#managerPaymentRows .manager-payment-row')];
    if (remaining.length === 1) {
      remaining[0].querySelectorAll('[data-manual-edited]').forEach((input) => delete input.dataset.manualEdited);
    }
    updateManagerPaymentRemoveButtons();
    updateManagerCheckoutSelection();
  });
  document.querySelectorAll('#managerPaymentRows .manager-payment-row').forEach(bindManagerPaymentRow);
  updateManagerPaymentRemoveButtons();
  document.getElementById('managerDiscount').addEventListener('input', updateManagerCheckoutSelection);
  document.getElementById('managerDiscount').addEventListener('blur', () =>
    window.formatBrazilianMoneyInput(document.getElementById('managerDiscount')));
  updateManagerCheckoutSelection();
}

function managerCurrencyCents(value) {
  return window.parseBrazilianMoneyCents(value);
}

function bindManagerPaymentRow(row) {
  const method = row.querySelector('[data-payment-method]');
  const amount = row.querySelector('[data-payment-amount]');
  const received = row.querySelector('[data-cash-received]');
  method.addEventListener('change', updateManagerCheckoutSelection);
  amount.addEventListener('input', () => {
    amount.dataset.manualEdited = 'true';
    updateManagerCheckoutSelection();
  });
  received.addEventListener('input', () => {
    received.dataset.manualEdited = 'true';
    updateManagerCheckoutSelection();
  });
  amount.addEventListener('blur', () => window.formatBrazilianMoneyInput(amount));
  received.addEventListener('blur', () => window.formatBrazilianMoneyInput(received));
}

function managerSelectedSubtotal() {
  const selected = Object.fromEntries(managerCheckoutSelectedItemQuantities);
  const items = (managerCheckoutDetail?.itens || []).map((item) => ({
    id: item.pedido_item_id,
    quantity: Number(item.quantidade),
    unitPriceCents: Math.round(Number(item.preco_unitario) * 100)
  }));
  return window.calculateSelectedSubtotalCents(items, selected) / 100;
}

function managerCanCloseSelection() {
  const selected = (managerCheckoutDetail?.itens || []).filter((item) =>
    (managerCheckoutSelectedItemQuantities.get(Number(item.pedido_item_id)) || 0) > 0);
  return selected.length > 0 && selected.every((item) => item.status === 'entregue');
}

function updateManagerCheckoutSelection() {
  const panel = document.getElementById('painel');
  const rows = [...panel.querySelectorAll('#managerPaymentRows .manager-payment-row')];
  if (!managerCheckoutPending) {
    const cashRows = rows.filter((row) => row.querySelector('[data-payment-method]').value === 'dinheiro');
    let autoRow = null;
    let otherPaymentsCents = 0;
    if (rows.length === 1) {
      autoRow = rows[0];
    } else if (cashRows.length === 1) {
      const otherRows = rows.filter((row) => row !== cashRows[0]);
      const otherAmounts = otherRows.map((row) => managerCurrencyCents(row.querySelector('[data-payment-amount]').value));
      if (otherAmounts.every((amount) => amount !== null)) {
        autoRow = cashRows[0];
        otherPaymentsCents = otherAmounts.reduce((sum, amount) => sum + amount, 0);
      }
    }
    if (autoRow) {
      const row = autoRow;
      const amount = row.querySelector('[data-payment-amount]');
      const received = row.querySelector('[data-cash-received]');
      const dueCents = Math.max(0, managerSelectedBill().totalCents - otherPaymentsCents);
      if (row.querySelector('[data-payment-method]').value === 'dinheiro' && !received.dataset.manualEdited) {
        received.value = (dueCents / 100).toFixed(2).replace('.', ',');
      }
      if (!amount.dataset.manualEdited) {
        amount.value = (dueCents / 100).toFixed(2).replace('.', ',');
      }
    }
  }
  for (const row of rows) {
    const isCash = row.querySelector('[data-payment-method]').value === 'dinheiro';
    const cashFields = row.querySelector('.manager-cash-received-field');
    const amount = row.querySelector('[data-payment-amount]');
    const received = row.querySelector('[data-cash-received]');
    const receivedCents = managerCurrencyCents(received.value);
    const allocatedCents = managerCurrencyCents(amount.value);
    cashFields.hidden = !isCash;
    received.required = isCash;
    amount.setCustomValidity(allocatedCents === null || allocatedCents <= 0
      ? 'Informe um valor válido maior que zero.' : '');
    received.setCustomValidity(isCash && (receivedCents === null || allocatedCents === null || receivedCents < allocatedCents)
      ? 'Informe um valor recebido igual ou maior que o valor pago em dinheiro.'
      : '');
    const hint = row.querySelector('[data-cash-change]');
    if (!isCash || receivedCents === null || allocatedCents === null) {
      hint.textContent = '';
      hint.classList.remove('error');
    } else {
      const difference = receivedCents - allocatedCents;
      hint.textContent = `Troco: ${formatManagerCashierMoney(difference / 100)}`;
      hint.classList.toggle('error', difference < 0);
    }
  }
  const discountInput = document.getElementById('managerDiscount');
  discountInput.setCustomValidity(discountInput.value.trim() !== '' && managerCurrencyCents(discountInput.value) === null
    ? 'Informe um desconto válido.' : '');
  const billLines = panel.querySelector('#managerBillLines');
  const submit = panel.querySelector('.manager-checkout-submit');
  const notice = panel.querySelector('#managerSelectionNotice');
  if (billLines) billLines.innerHTML = managerBillLinesHtml();
  window.updateAccountSplitCalculator('managerAccountSplit', managerSelectedBill().totalCents / 100);
  if (submit) submit.disabled = managerCheckoutSubmitting || !managerCanCloseSelection();
  if (notice) {
    const blocked = (managerCheckoutDetail?.itens || []).filter((item) =>
      managerCheckoutSelectedItemIds.has(Number(item.pedido_item_id)) && item.status !== 'entregue').length;
    notice.hidden = blocked === 0;
    notice.textContent = blocked
      ? `${blocked} item(ns) selecionado(s) ainda não foram entregues. Desmarque-os ou aguarde a entrega.`
      : '';
  }
}

async function abrirCaixaMesa(mesaId) {
  managerCheckoutMesaId = Number(mesaId);
  managerCheckoutDetail = null;
  managerCheckoutSubmitting = false;
  managerCheckoutPending = null;
  managerCheckoutChargeFee = true;
  const panel = document.getElementById('painel');
  panel.innerHTML = '<div class="loading">Carregando caixa da mesa...</div>';

  const saved = sessionStorage.getItem(managerCheckoutStorageKey(managerCheckoutMesaId));
  if (saved) {
    try {
      managerCheckoutPending = JSON.parse(saved);
      managerCheckoutChargeFee = managerCheckoutPending.body.taxa_servico === true;
      managerCheckoutPending.body.pagamentos = (managerCheckoutPending.body.pagamentos || []).map((payment) =>
        payment.forma_pagamento === 'dinheiro' && payment.valor_recebido === undefined
          ? { ...payment, valor_recebido: payment.valor }
          : payment);
    } catch (error) {
      sessionStorage.removeItem(managerCheckoutStorageKey(managerCheckoutMesaId));
      console.error('Fechamento pendente inválido:', error);
      panel.innerHTML = '<div class="loading error">Não foi possível recuperar os dados do fechamento pendente.</div>';
      return;
    }
  }

  try {
    const response = await window.apiFetch(`${MANAGER_CASHIER_API_URL}/caixa/contas/${managerCheckoutMesaId}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Falha ao carregar o caixa (${response.status})`);
    managerCheckoutDetail = data;
    managerCheckoutSelectedItemIds = new Set(managerCheckoutPending?.body.item_ids
      ? managerCheckoutPending.body.item_ids.map(Number)
      : data.itens.map((item) => Number(item.pedido_item_id)));
    managerCheckoutSelectedItemQuantities = new Map(data.itens.map((item) => {
      const id = Number(item.pedido_item_id);
      const selected = managerCheckoutPending?.body.item_ids
        ? managerCheckoutPending.body.item_ids.includes(id)
        : true;
      const quantity = Number(managerCheckoutPending?.body.item_quantities?.[id]
        ?? (selected ? item.quantidade : 0));
      return [id, Math.min(quantity, Number(item.quantidade))];
    }));
    managerCheckoutSelectedItemIds = new Set([...managerCheckoutSelectedItemQuantities]
      .filter(([, quantity]) => quantity > 0).map(([id]) => id));
    renderManagerCheckout();
  } catch (error) {
    panel.innerHTML = `<div class="loading error">${escapeManagerCashierHtml(error.message)}</div><button class="secondary btn-voltar" type="button" data-action="voltar-mesa">Voltar à mesa</button>`;
  }
}

function readManagerCheckoutBody() {
  const panel = document.getElementById('managerPaymentRows');
  return {
    mesa_id: managerCheckoutMesaId,
    item_ids: [...managerCheckoutSelectedItemIds].sort((a, b) => a - b),
    item_quantities: Object.fromEntries([...managerCheckoutSelectedItemQuantities]
      .filter(([, quantity]) => quantity > 0).map(([id, quantity]) => [id, quantity])),
    pagamentos: [...panel.querySelectorAll('.manager-payment-row')].map((row) => {
      const method = row.querySelector('[data-payment-method]').value;
      const payment = {
        forma_pagamento: method,
        valor: managerCurrencyCents(row.querySelector('[data-payment-amount]').value) / 100
      };
      if (method === 'dinheiro') {
        payment.valor_recebido = (managerCurrencyCents(row.querySelector('[data-cash-received]').value) ?? 0) / 100;
      }
      return payment;
    }),
    desconto: (managerCurrencyCents(document.getElementById('managerDiscount').value) ?? 0) / 100,
    taxa_servico: managerCheckoutChargeFee
  };
}

async function submitManagerCheckout(event) {
  event.preventDefault();
  if (managerCheckoutSubmitting || (!managerCheckoutPending && !managerCanCloseSelection())) return;

  const body = managerCheckoutPending?.body || readManagerCheckoutBody();
  if (managerCheckoutPending && JSON.stringify(managerCheckoutPending.body) !== JSON.stringify(body)) {
    renderManagerCheckoutMessage('Há uma tentativa sem confirmação. Reenvie os mesmos pagamentos e desconto antes de alterá-los.', 'error');
    return;
  }
  if (!managerCheckoutPending) {
    managerCheckoutPending = { key: window.createRequestId(), body };
    sessionStorage.setItem(managerCheckoutStorageKey(managerCheckoutMesaId), JSON.stringify(managerCheckoutPending));
  }

  managerCheckoutSubmitting = true;
  renderManagerCheckout();
  try {
    const response = await window.apiFetch(`${MANAGER_CASHIER_API_URL}/pedidos/fechar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': managerCheckoutPending.key },
      body: JSON.stringify(managerCheckoutPending.body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || `Falha ao fechar a mesa (${response.status})`);
      error.status = response.status;
      throw error;
    }

    const closedMesaId = managerCheckoutMesaId;
    sessionStorage.removeItem(managerCheckoutStorageKey(closedMesaId));
    managerCheckoutPending = null;
    managerCheckoutSubmitting = false;
    if (typeof window.atualizarMesaAposFechamento === 'function') {
      await window.atualizarMesaAposFechamento(closedMesaId);
    }
    const panel = document.getElementById('painel');
    const change = (result.pagamentos || []).reduce((sum, payment) => sum + Number(payment.troco || 0), 0);
    const fee = Number(result.taxa_servico) > 0 ? ` (com 10%: ${formatManagerCashierMoney(result.taxa_servico)})` : ' (sem 10%)';
    const summary = `${result.message}. Total registrado: ${formatManagerCashierMoney(result.total)}${fee}.${change > 0 ? ` Troco: ${formatManagerCashierMoney(change)}.` : ''}`;
    panel.insertAdjacentHTML('afterbegin', `<div class="notice success">${escapeManagerCashierHtml(summary)}</div>`);
  } catch (error) {
    if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
      sessionStorage.removeItem(managerCheckoutStorageKey(managerCheckoutMesaId));
      managerCheckoutPending = null;
    }
    managerCheckoutSubmitting = false;
    renderManagerCheckout();
    renderManagerCheckoutMessage(error.message || 'Não foi possível fechar a mesa.', 'error');
  }
}

window.abrirCaixaMesa = abrirCaixaMesa;
