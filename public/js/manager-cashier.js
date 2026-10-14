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
            <div>
              <strong>${escapeManagerCashierHtml(item.quantidade)} × ${escapeManagerCashierHtml(item.produto)}</strong>
              <div class="manager-checkout-muted">Unitário: ${formatManagerCashierMoney(item.preco_unitario)}${item.observacao ? ` · ${escapeManagerCashierHtml(item.observacao)}` : ''}</div>
              <div class="manager-checkout-muted">Status: ${escapeManagerCashierHtml(item.status)}</div>
            </div>
            <strong>${formatManagerCashierMoney(item.subtotal)}</strong>
          </div>
        `).join('')}
      </div>
      ${detail.itens_bloqueando_fechamento > 0 ? `<div class="notice error">Fechamento bloqueado: ${Number(detail.itens_bloqueando_fechamento)} item(ns) ainda não foram entregues.</div>` : ''}
      <div class="manager-checkout-total"><span>Total dos itens entregues</span><strong>${formatManagerCashierMoney(detail.total)}</strong></div>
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
                <label>Valor (R$)
                  <input data-payment-amount type="number" min="0.01" step="0.01" inputmode="decimal" value="${escapeManagerCashierHtml(payment.valor ?? '')}" required>
                </label>
              </div>
            `).join('')}
          </div>
          <button class="secondary" id="managerAddPayment" type="button">Adicionar pagamento</button>
          <label class="manager-discount">Desconto (R$)
            <input id="managerDiscount" type="number" min="0" step="0.01" inputmode="decimal" value="${escapeManagerCashierHtml(managerCheckoutPending?.body.desconto ?? 0)}">
          </label>
        </fieldset>
        ${managerCheckoutPending ? '<div class="notice">Existe um fechamento sem confirmação. Reenvie sem alterar os dados; a chave evita duplicação.</div>' : ''}
        <div id="managerCheckoutMessage" class="notice" role="status" hidden></div>
        <button class="btn-acao btn-fechar manager-checkout-submit" type="submit" ${managerCheckoutSubmitting || !detail.pode_fechar ? 'disabled' : ''}>
          ${managerCheckoutPending ? 'Confirmar fechamento com segurança' : 'Registrar pagamento e fechar mesa'}
        </button>
      </form>
    </section>
  `;

  document.getElementById('managerCheckoutBack').addEventListener('click', () => {
    const table = document.querySelector(`#mesas [data-id="${managerCheckoutMesaId}"]`);
    if (table) window.abrirMesa(table);
  });
  document.getElementById('managerCheckoutForm').addEventListener('submit', submitManagerCheckout);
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
      <label>Valor (R$)
        <input data-payment-amount type="number" min="0.01" step="0.01" inputmode="decimal" required>
      </label>
    `;
    document.getElementById('managerPaymentRows').append(row);
  });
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
    renderManagerCheckout();
  } catch (error) {
    panel.innerHTML = `<div class="loading error">${escapeManagerCashierHtml(error.message)}</div><button class="btn-voltar" type="button" onclick="abrirMesa(mesaSelecionada)">Voltar à mesa</button>`;
  }
}

function readManagerCheckoutBody() {
  const panel = document.getElementById('managerPaymentRows');
  return {
    mesa_id: managerCheckoutMesaId,
    pagamentos: [...panel.querySelectorAll('.manager-payment-row')].map((row) => ({
      forma_pagamento: row.querySelector('[data-payment-method]').value,
      valor: Number(row.querySelector('[data-payment-amount]').value)
    })),
    desconto: Number(document.getElementById('managerDiscount').value || 0)
  };
}

async function submitManagerCheckout(event) {
  event.preventDefault();
  if (managerCheckoutSubmitting || !managerCheckoutDetail?.pode_fechar) return;

  const body = readManagerCheckoutBody();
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
    const summary = result.closed === false
      ? result.message
      : `Conta fechada. Total registrado: ${formatManagerCashierMoney(result.total)}.`;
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
