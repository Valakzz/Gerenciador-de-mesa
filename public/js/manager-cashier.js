const MANAGER_CASHIER_API_URL = window.location.origin;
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

function escapeManagerCashierHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}
function formatManagerCashierMoney(value) {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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
        <button class="btn-voltar" id="managerCheckoutBack" type="button">← Voltar à mesa</button>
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
      <div class="manager-checkout-total"><span>Total dos itens selecionados</span><strong>${formatManagerCashierMoney(managerSelectedSubtotal())}</strong></div>
      <div id="managerAccountSplit"></div>
      <div id="managerSelectionNotice" class="notice error" hidden></div>
      <form id="managerCheckoutForm">
        <fieldset ${locked ? 'disabled' : ''}>
          <legend>Pagamentos declarados</legend>
          <div id="managerPaymentRows">
            ${payments.map((payment, index) => `
              <div class="manager-payment-row">
                <label>Forma de pagamento
                  <select data-payment-method required>
                    ${Object.entries(MANAGER_CASHIER_PAYMENT_LABELS).map(([value, label]) => `<option value="${value}" ${payment.forma_pagamento === value ? 'selected' : ''}>${label}</option>`).join('')}
                  </select>
                </label>
                <label>Valor aplicado à conta (R$)
                  <input data-payment-amount type="text" inputmode="decimal" placeholder="0,00" value="${escapeManagerCashierHtml(payment.valor ?? '')}" required>
                </label>
                <label class="manager-cash-received-field" ${payment.forma_pagamento === 'dinheiro' ? '' : 'hidden'}>Valor recebido em dinheiro (R$)
                  <input data-cash-received type="text" inputmode="decimal" placeholder="0,00" value="${escapeManagerCashierHtml(payment.valor_recebido ?? payment.valor ?? '')}" ${payment.forma_pagamento === 'dinheiro' ? 'required' : ''}>
                  <span class="manager-cash-change" data-cash-change aria-live="polite"></span>
                </label>
              </div>
            `).join('')}
          </div>
          <button class="secondary" id="managerAddPayment" type="button">Adicionar pagamento</button>
          <label class="manager-discount">Desconto (R$)
            <input id="managerDiscount" type="text" inputmode="decimal" placeholder="0,00" value="${escapeManagerCashierHtml(managerCheckoutPending?.body.desconto ?? 0)}">
          </label>
        </fieldset>
        ${managerCheckoutPending ? '<div class="notice">Existe um fechamento sem confirmação. Reenvie sem alterar os dados; a chave evita duplicação.</div>' : ''}
        <div id="managerCheckoutMessage" class="notice" role="status" hidden></div>
        <button class="btn-acao btn-fechar manager-checkout-submit" type="submit" ${managerCheckoutSubmitting || !managerCanCloseSelection() ? 'disabled' : ''}>
          ${managerCheckoutPending ? 'Confirmar fechamento com segurança' : 'Registrar pagamento dos itens selecionados'}
        </button>
      </form>
    </section>
  `;

  window.renderAccountSplitCalculator(managerSelectedSubtotal(), 'managerAccountSplit');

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
    const row = document.createElement('div');
    row.className = 'manager-payment-row';
    row.innerHTML = `
      <label>Forma de pagamento
        <select data-payment-method required>
          ${Object.entries(MANAGER_CASHIER_PAYMENT_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}
        </select>
      </label>
      <label>Valor aplicado à conta (R$)
        <input data-payment-amount type="text" inputmode="decimal" placeholder="0,00" required>
      </label>
      <label class="manager-cash-received-field">Valor recebido em dinheiro (R$)
        <input data-cash-received type="text" inputmode="decimal" placeholder="0,00" required>
        <span class="manager-cash-change" data-cash-change aria-live="polite"></span>
      </label>
    `;
    document.getElementById('managerPaymentRows').append(row);
    bindManagerPaymentRow(row);
    updateManagerCheckoutSelection();
  });
  document.querySelectorAll('#managerPaymentRows .manager-payment-row').forEach(bindManagerPaymentRow);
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
      const selectedCents = Math.round(managerSelectedSubtotal() * 100);
      const discountCents = managerCurrencyCents(document.getElementById('managerDiscount').value) || 0;
      const dueCents = Math.max(0, selectedCents - discountCents - otherPaymentsCents);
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
  const total = panel.querySelector('.manager-checkout-total strong');
  const submit = panel.querySelector('.manager-checkout-submit');
  const notice = panel.querySelector('#managerSelectionNotice');
  if (total) total.textContent = formatManagerCashierMoney(managerSelectedSubtotal());
  window.updateAccountSplitCalculator('managerAccountSplit', managerSelectedSubtotal());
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
  const panel = document.getElementById('painel');
  panel.innerHTML = '<div class="loading">Carregando caixa da mesa...</div>';

  const saved = sessionStorage.getItem(managerCheckoutStorageKey(managerCheckoutMesaId));
  if (saved) {
    try {
      managerCheckoutPending = JSON.parse(saved);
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
    panel.innerHTML = `<div class="loading error">${escapeManagerCashierHtml(error.message)}</div><button class="btn-voltar" type="button" onclick="abrirMesa(mesaSelecionada)">Voltar à mesa</button>`;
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
    desconto: (managerCurrencyCents(document.getElementById('managerDiscount').value) ?? 0) / 100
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
    const summary = `${result.message}. Total registrado: ${formatManagerCashierMoney(result.total)}.${change > 0 ? ` Troco: ${formatManagerCashierMoney(change)}.` : ''}`;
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
