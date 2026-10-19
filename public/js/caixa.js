const API_BASE_URL = window.location.origin;
const state = {
  accounts: [],
  selectedId: null,
  detail: null,
  closing: false,
  pendingClose: null,
  selectedItemIds: null,
  selectionPausedUntil: 0,
  selectionVersion: 0
};
const PAYMENT_LABELS = {
  dinheiro: 'Dinheiro',
  cartao_debito: 'Cartão de débito',
  cartao_credito: 'Cartão de crédito',
  pix: 'Pix'
};

function byId(id) { return document.getElementById(id); }

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function money(value) {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function message(text, type = '') {
  const element = byId('message');
  element.textContent = text;
  element.className = `notice ${type}`.trim();
  element.hidden = !text;
}

async function api(url, options = {}) {
  const response = await window.apiFetch(url, options);
  if (response.status === 401) {
    window.clearRestaurantAccessToken();
    const error = new Error('Token inválido ou expirado. Informe o ADMIN_TOKEN configurado para o caixa.');
    error.status = 401;
    throw error;
  }
  if (response.status === 403) {
    const error = new Error('O caixa exige o perfil administrador.');
    error.status = 403;
    throw error;
  }
  return response;
}

async function loadAccounts(refreshSelectedDetail = true) {
  const selectionVersion = state.selectionVersion;
  try {
    const response = await api(`${API_BASE_URL}/caixa/contas`);
    if (!response.ok) throw new Error(`Falha ao consultar contas (${response.status})`);
    state.accounts = await response.json();
    renderAccounts();
    byId('connection').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    if (state.selectedId && !state.accounts.some((account) => Number(account.mesa_id) === Number(state.selectedId))) {
      if (state.pendingClose) {
        byId('detailPanel').innerHTML = '<div class="notice">A conta não aparece mais como aberta. Recupere a confirmação do fechamento com a mesma chave idempotente.</div><button id="retryPendingClose" class="primary" type="button">Recuperar confirmação do fechamento</button>';
        byId('retryPendingClose').addEventListener('click', retryPendingClose);
      } else {
        state.selectedId = null;
        state.detail = null;
        state.selectedItemIds = null;
        byId('detailPanel').innerHTML = '<div class="empty">A conta foi fechada ou não possui itens ativos.</div>';
      }
    } else if (refreshSelectedDetail && state.selectedId && !state.pendingClose
      && selectionVersion === state.selectionVersion
      && Date.now() >= state.selectionPausedUntil) {
      await loadDetail(state.selectedId);
    }
  } catch (error) {
    byId('accounts').innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
    byId('connection').textContent = 'Sem conexão';
    message(error.message, 'error');
  }
}

async function loadCashReport() {
  try {
    const response = await api(`${API_BASE_URL}/caixa/relatorio`);
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `Falha ao consultar relatório (${response.status})`);
    }
    const report = await response.json();
    byId('cashReceived').textContent = money(report.total_dinheiro);
    const host = byId('closedAccounts');
    if (!report.fechamentos.length) {
      host.innerHTML = '<div class="empty">Nenhuma conta fechada ainda.</div>';
    } else {
      host.innerHTML = report.fechamentos.map((account) => {
        const payments = (account.pagamentos || []).map((payment) =>
          `${escapeHtml(PAYMENT_LABELS[payment.forma_pagamento] || payment.forma_pagamento)} ${money(payment.valor)}${Number(payment.troco) > 0 ? ` (troco ${money(payment.troco)})` : ''}`
        ).join(' · ');
        const garcons = (account.garcons || []).filter(Boolean).join(', ') || 'Não informado';
        return `
          <article class="closed-account">
            <div class="closed-account-heading">
              <strong>Mesa ${escapeHtml(account.mesa_numero)} · Fechamento #${escapeHtml(account.id)}</strong>
              <span>${escapeHtml(new Date(account.criado_em).toLocaleString('pt-BR'))}</span>
            </div>
            <div class="closed-account-meta">Garçom: ${escapeHtml(garcons)}</div>
            <div class="closed-account-meta">Subtotal ${money(account.subtotal)} · Desconto ${money(account.desconto)}</div>
            <div class="closed-account-meta">Pagamentos: ${payments || 'Sem pagamentos'}</div>
            <strong class="closed-account-total">Total ${money(account.total)}</strong>
          </article>
        `;
      }).join('');
    }
    byId('reportUpdated').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  } catch (error) {
    byId('closedAccounts').innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
    byId('reportUpdated').textContent = 'Falha ao atualizar';
  }
}

function renderAccounts() {
  const host = byId('accounts');
  if (!state.accounts.length) {
    host.innerHTML = '<div class="empty">Não há contas abertas.</div>';
    return;
  }
  host.innerHTML = state.accounts.map((account) => `
    <button type="button" class="account ${Number(account.mesa_id) === Number(state.selectedId) ? 'selected' : ''}" data-account-id="${Number(account.mesa_id)}">
      <span><strong>Mesa ${escapeHtml(account.mesa_numero)}</strong><small>${Number(account.itens)} itens · ${Number(account.itens_bloqueando_fechamento)} aguardando entrega</small></span>
      <span class="amount">${money(account.total)}</span>
    </button>
  `).join('');
}

async function loadDetail(mesaId) {
  try {
    const selectionVersion = state.selectionVersion;
    const sameAccount = Number(state.selectedId) === Number(mesaId);
    const response = await api(`${API_BASE_URL}/caixa/contas/${Number(mesaId)}`);
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Não foi possível consultar a conta.');
    }
    if (selectionVersion !== state.selectionVersion) return;
    state.detail = await response.json();
    state.selectedId = Number(mesaId);
    const savedClose = sessionStorage.getItem(`pending-close:${state.selectedId}`);
    if (savedClose) {
      try {
        state.pendingClose = JSON.parse(savedClose);
        state.pendingClose.body.pagamentos = (state.pendingClose.body.pagamentos || []).map((payment) =>
          payment.forma_pagamento === 'dinheiro' && payment.valor_recebido === undefined
            ? { ...payment, valor_recebido: payment.valor }
            : payment);
      }
      catch (error) {
        sessionStorage.removeItem(`pending-close:${state.selectedId}`);
        state.pendingClose = null;
        console.error('Tentativa de fechamento persistida inválida:', error);
      }
    } else {
      state.pendingClose = null;
    }
    const itemIds = state.detail.itens.map((item) => Number(item.pedido_item_id));
    if (state.pendingClose?.body.item_ids) {
      state.selectedItemIds = new Set(state.pendingClose.body.item_ids.map(Number));
    } else if (sameAccount && state.selectedItemIds) {
      state.selectedItemIds = new Set(itemIds.filter((id) => state.selectedItemIds.has(id)));
    } else {
      state.selectedItemIds = new Set(itemIds);
    }
    renderAccounts();
    renderDetail();
  } catch (error) {
    message(error.message, 'error');
  }
}

function paymentRowsForRender() {
  const saved = state.pendingClose?.body.pagamentos;
  return Array.isArray(saved) && saved.length ? saved : [{ forma_pagamento: 'dinheiro', valor: '' }];
}

function renderDetail() {
  const detail = state.detail;
  if (!detail) return;
  const items = detail.itens || [];
  const openItemIds = new Set(items.map((item) => Number(item.pedido_item_id)));
  if (state.pendingClose?.body.item_ids?.some((id) => !openItemIds.has(Number(id)))) {
    byId('detailPanel').innerHTML = `
      <div class="notice">Há um fechamento sem confirmação. Recupere o resultado usando a mesma chave para evitar duplicar o pagamento.</div>
      <button id="retryPendingClose" class="primary" type="button">Recuperar confirmação do fechamento</button>
    `;
    byId('retryPendingClose').addEventListener('click', retryPendingClose);
    return;
  }
  const locked = state.closing || Boolean(state.pendingClose);
  const paymentRows = paymentRowsForRender();
  const selectedCount = state.selectedItemIds?.size || 0;
  const allSelected = selectedCount === items.length;
  byId('detailPanel').innerHTML = `
    <h2>Conta · Mesa ${escapeHtml(detail.mesa.numero)}</h2>
    <div>${items.map((item) => `
      <div class="line-item">
        <input class="item-selection" type="checkbox" data-item-id="${Number(item.pedido_item_id)}" ${state.selectedItemIds?.has(Number(item.pedido_item_id)) ? 'checked' : ''} ${locked ? 'disabled' : ''} aria-label="Selecionar ${escapeHtml(item.produto)}">
        <div><strong>${escapeHtml(item.quantidade)} × ${escapeHtml(item.produto)}</strong>
          <div class="muted">Unitário: ${money(item.preco_unitario)}${item.observacao ? ` · ${escapeHtml(item.observacao)}` : ''}</div>
          <div class="muted">Andamento: ${escapeHtml(item.status)}</div>
          ${item.garcom_nickname ? `<div class="muted">Garçom: ${escapeHtml(item.garcom_nickname)}</div>` : ''}
        </div>
        <strong>${money(item.subtotal)}</strong>
      </div>
    `).join('')}</div>
    <label class="select-all-items"><input id="selectAllItems" type="checkbox" ${allSelected ? 'checked' : ''} ${locked ? 'disabled' : ''}> Selecionar todos</label>
    <div id="selectionNotice" class="notice error" hidden></div>
    <div class="total"><span>Total dos itens selecionados</span><span id="selectedTotal">${money(selectedItemsTotal())}</span></div>
    <div id="cashierAccountSplit"></div>
    <form id="closeForm">
      <label>Pagamentos declarados</label>
      <div id="paymentRows">${paymentRows.map((payment, index) => `
        <div class="form-row payment-row">
          <div><label for="paymentMethod-${index}">Forma de pagamento</label>
            <select id="paymentMethod-${index}" data-payment-method required ${locked ? 'disabled' : ''}>
              ${Object.entries(PAYMENT_LABELS).map(([value, label]) => `<option value="${value}" ${payment.forma_pagamento === value ? 'selected' : ''}>${label}</option>`).join('')}
            </select>
          </div>
          <div><label for="paymentAmount-${index}">Valor aplicado à conta (R$)</label>
            <input id="paymentAmount-${index}" data-payment-amount type="number" min="0.01" step="0.01" inputmode="decimal" value="${escapeHtml(payment.valor ?? '')}" required ${locked ? 'disabled' : ''} />
          </div>
          <div class="cash-received-field" ${payment.forma_pagamento === 'dinheiro' ? '' : 'hidden'}>
            <label for="cashReceived-${index}">Valor recebido em dinheiro (R$)</label>
            <input id="cashReceived-${index}" data-cash-received type="number" min="0.01" step="0.01" inputmode="decimal" value="${escapeHtml(payment.valor_recebido ?? payment.valor ?? '')}" ${payment.forma_pagamento === 'dinheiro' ? 'required' : ''} ${locked ? 'disabled' : ''} />
            <span class="cash-change-hint" data-cash-change aria-live="polite"></span>
          </div>
        </div>
      `).join('')}</div>
      <button class="secondary" id="addPayment" type="button" ${locked ? 'disabled' : ''}>Adicionar pagamento</button>
      <div class="form-row">
        <div><label for="discount">Desconto (R$)</label><input id="discount" type="number" min="0" step="0.01" value="${escapeHtml(state.pendingClose?.body.desconto ?? 0)}" inputmode="decimal" ${locked ? 'disabled' : ''} /></div>
      </div>
      <div id="pendingCloseMessage" class="notice" ${state.pendingClose ? '' : 'hidden'}>A confirmação anterior foi perdida. Reenvie sem alterar os dados; a chave evita duplicar o fechamento.</div>
      <button class="primary" type="submit" ${state.closing || !selectionCanClose() ? 'disabled' : ''}>${state.pendingClose ? 'Confirmar fechamento com segurança' : 'Registrar pagamento dos itens selecionados'}</button>
    </form>
  `;
  const accountTotal = items.reduce((sum, item) => sum + Number(item.subtotal), 0);
  window.renderAccountSplitCalculator(accountTotal, 'cashierAccountSplit');
  byId('selectAllItems').addEventListener('change', (event) => {
    state.selectionPausedUntil = Date.now() + 15000;
    state.selectionVersion += 1;
    state.selectedItemIds = event.currentTarget.checked
      ? new Set(items.map((item) => Number(item.pedido_item_id)))
      : new Set();
    byId('detailPanel').querySelectorAll('[data-item-id]').forEach((checkbox) => {
      checkbox.checked = event.currentTarget.checked;
    });
    updateSelectionDisplay();
  });
  byId('detailPanel').querySelectorAll('[data-item-id]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      state.selectionPausedUntil = Date.now() + 15000;
      state.selectionVersion += 1;
      const id = Number(checkbox.dataset.itemId);
      if (checkbox.checked) state.selectedItemIds.add(id);
      else state.selectedItemIds.delete(id);
      const selectAll = byId('selectAllItems');
      selectAll.checked = state.selectedItemIds.size === items.length;
      selectAll.indeterminate = state.selectedItemIds.size > 0 && !selectAll.checked;
      updateSelectionDisplay();
    });
  });
  byId('closeForm').addEventListener('submit', closeAccount);
  byId('discount').addEventListener('input', updateSelectionDisplay);
  byId('addPayment').addEventListener('click', () => {
    if (state.closing || state.pendingClose) return;
    const index = byId('paymentRows').querySelectorAll('.payment-row').length;
    const row = document.createElement('div');
    row.className = 'form-row payment-row';
    row.innerHTML = `
      <div><label for="paymentMethod-${index}">Forma de pagamento</label>
        <select id="paymentMethod-${index}" data-payment-method required>
          ${Object.entries(PAYMENT_LABELS).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}
        </select>
      </div>
      <div><label for="paymentAmount-${index}">Valor aplicado à conta (R$)</label>
        <input id="paymentAmount-${index}" data-payment-amount type="number" min="0.01" step="0.01" inputmode="decimal" required />
      </div>
      <div class="cash-received-field">
        <label for="cashReceived-${index}">Valor recebido em dinheiro (R$)</label>
        <input id="cashReceived-${index}" data-cash-received type="number" min="0.01" step="0.01" inputmode="decimal" required />
        <span class="cash-change-hint" data-cash-change aria-live="polite"></span>
      </div>
    `;
    byId('paymentRows').append(row);
    bindPaymentRow(row);
    updateSelectionDisplay();
  });
  byId('paymentRows').querySelectorAll('.payment-row').forEach(bindPaymentRow);
  updateSelectionDisplay();
}

function paymentCents(value) {
  if (value === '' || value === null || value === undefined) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
}

function bindPaymentRow(row) {
  const method = row.querySelector('[data-payment-method]');
  const amount = row.querySelector('[data-payment-amount]');
  const received = row.querySelector('[data-cash-received]');
  method.addEventListener('change', updateSelectionDisplay);
  amount.addEventListener('input', updateSelectionDisplay);
  received.addEventListener('input', updateSelectionDisplay);
}

function selectedItemsTotal() {
  return (state.detail?.itens || []).reduce((sum, item) =>
    state.selectedItemIds?.has(Number(item.pedido_item_id)) ? sum + Number(item.subtotal) : sum, 0);
}

function selectionCanClose() {
  const selected = (state.detail?.itens || []).filter((item) =>
    state.selectedItemIds?.has(Number(item.pedido_item_id)));
  return selected.length > 0 && selected.every((item) => item.status === 'entregue');
}

function updateSelectionDisplay() {
  const rows = [...byId('paymentRows').querySelectorAll('.payment-row')];
  if (!state.pendingClose) {
    const cashRows = rows.filter((row) => row.querySelector('[data-payment-method]').value === 'dinheiro');
    let autoRow = null;
    let otherPaymentsCents = 0;
    if (rows.length === 1) {
      autoRow = rows[0];
    } else if (cashRows.length === 1) {
      const otherRows = rows.filter((row) => row !== cashRows[0]);
      const otherAmounts = otherRows.map((row) => paymentCents(row.querySelector('[data-payment-amount]').value));
      if (otherAmounts.every((amount) => amount !== null)) {
        autoRow = cashRows[0];
        otherPaymentsCents = otherAmounts.reduce((sum, amount) => sum + amount, 0);
      }
    }
    if (autoRow) {
      const row = autoRow;
      const amount = row.querySelector('[data-payment-amount]');
      const received = row.querySelector('[data-cash-received]');
      const oldAmount = paymentCents(amount.value);
      const discountCents = paymentCents(byId('discount').value) || 0;
      const dueCents = Math.max(0, Math.round(selectedItemsTotal() * 100) - discountCents - otherPaymentsCents);
      const receivedCents = paymentCents(received.value);
      if (row.querySelector('[data-payment-method]').value === 'dinheiro'
        && (receivedCents === null || receivedCents === oldAmount)) {
        received.value = (dueCents / 100).toFixed(2);
      }
      amount.value = (dueCents / 100).toFixed(2);
    }
  }
  for (const row of rows) {
    const isCash = row.querySelector('[data-payment-method]').value === 'dinheiro';
    const cashFields = row.querySelector('.cash-received-field');
    const amount = row.querySelector('[data-payment-amount]');
    const received = row.querySelector('[data-cash-received]');
    const receivedCents = paymentCents(received.value);
    const allocatedCents = paymentCents(amount.value);
    cashFields.hidden = !isCash;
    received.required = isCash;
    received.setCustomValidity(isCash && (receivedCents === null || allocatedCents === null || receivedCents < allocatedCents)
      ? 'Informe um valor recebido igual ou maior que o valor pago em dinheiro.'
      : '');
    const hint = row.querySelector('[data-cash-change]');
    if (!isCash || receivedCents === null || allocatedCents === null) {
      hint.textContent = '';
      hint.classList.remove('error');
    } else {
      const changeCents = receivedCents - allocatedCents;
      hint.textContent = changeCents < 0 ? 'Valor recebido insuficiente.' : `Troco: ${money(changeCents / 100)}`;
      hint.classList.toggle('error', changeCents < 0);
    }
  }
  const total = byId('selectedTotal');
  const submit = byId('closeForm')?.querySelector('[type="submit"]');
  const notice = byId('selectionNotice');
  if (total) total.textContent = money(selectedItemsTotal());
  if (submit) submit.disabled = state.closing || !selectionCanClose();
  if (notice) {
    const blockedCount = (state.detail?.itens || []).filter((item) =>
      state.selectedItemIds?.has(Number(item.pedido_item_id)) && item.status !== 'entregue').length;
    notice.hidden = blockedCount === 0;
    notice.textContent = blockedCount
      ? `${blockedCount} item(ns) selecionado(s) ainda não foram entregues. Desmarque-os ou aguarde a entrega.`
      : '';
  }
}

function getPendingClose() {
  if (state.pendingClose?.key) return state.pendingClose;
  const saved = sessionStorage.getItem(`pending-close:${state.selectedId}`);
  if (!saved) return null;
  try {
    state.pendingClose = JSON.parse(saved);
    state.pendingClose.body.pagamentos = (state.pendingClose.body.pagamentos || []).map((payment) =>
      payment.forma_pagamento === 'dinheiro' && payment.valor_recebido === undefined
        ? { ...payment, valor_recebido: payment.valor }
        : payment);
    return state.pendingClose;
  } catch (error) {
    sessionStorage.removeItem(`pending-close:${state.selectedId}`);
    state.pendingClose = null;
    console.error('Tentativa de fechamento persistida inválida:', error);
    return null;
  }
}

function readCloseBody() {
  const payments = [...byId('paymentRows').querySelectorAll('.payment-row')].map((row) => {
    const method = row.querySelector('[data-payment-method]').value;
    const payment = {
      forma_pagamento: method,
      valor: Number(row.querySelector('[data-payment-amount]').value)
    };
    if (method === 'dinheiro') payment.valor_recebido = Number(row.querySelector('[data-cash-received]').value);
    return payment;
  });
  return {
    mesa_id: Number(state.selectedId),
    item_ids: [...(state.selectedItemIds || [])].sort((a, b) => a - b),
    pagamentos: payments,
    desconto: Number(byId('discount').value || 0)
  };
}

async function performClose(submission) {
  state.closing = true;
  if (state.detail) renderDetail();
  try {
    const response = await api(`${API_BASE_URL}/pedidos/fechar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': submission.key },
      body: JSON.stringify(submission.body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || `Falha ao fechar a conta (${response.status})`);
      error.status = response.status;
      throw error;
    }
    const closedMesaId = Number(submission.body.mesa_id);
    sessionStorage.removeItem(`pending-close:${closedMesaId}`);
    state.pendingClose = null;
    if (result.closed === false) {
      message(result.message, 'success');
      state.selectedItemIds = null;
      await loadAccounts(false);
      if (state.selectedId) await loadDetail(closedMesaId);
    } else {
      state.selectedId = null;
      state.detail = null;
      state.selectedItemIds = null;
      const paymentSummary = result.pagamentos.map((payment) => `${PAYMENT_LABELS[payment.forma_pagamento]} ${money(payment.valor)}`).join(' + ');
      const changeSummary = result.pagamentos.reduce((sum, payment) => sum + Number(payment.troco || 0), 0);
      message(`Conta fechada. ${paymentSummary}. Total: ${money(result.total)}${changeSummary > 0 ? `. Troco: ${money(changeSummary)}` : ''}${result.replayed ? ' (confirmação recuperada)' : ''}.`, 'success');
      byId('detailPanel').innerHTML = `<div class="notice success receipt">${escapeHtml(result.message)}<br>Total registrado: ${money(result.total)}<br>Histórico #${escapeHtml(result.historico.id)}</div>`;
    }
    await Promise.all([state.selectedId ? Promise.resolve() : loadAccounts(), loadCashReport()]);
  } catch (error) {
    if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
      sessionStorage.removeItem(`pending-close:${submission.body.mesa_id}`);
      state.pendingClose = null;
    }
    message(error.message || 'Falha ao fechar a conta.', 'error');
  } finally {
    state.closing = false;
    if (state.detail) renderDetail();
  }
}

async function retryPendingClose() {
  const submission = getPendingClose();
  if (!submission || state.closing) return;
  await performClose(submission);
}

async function closeAccount(event) {
  event.preventDefault();
  if (!state.detail || state.closing || !selectionCanClose()) return;
  let submission = getPendingClose();
  const body = submission && !Array.isArray(submission.body.item_ids)
    ? submission.body
    : readCloseBody();
  if (submission && JSON.stringify(submission.body) !== JSON.stringify(body)) {
    message('Há uma tentativa sem confirmação. Reenvie os mesmos pagamentos e desconto antes de alterá-los.', 'error');
    return;
  }
  if (!submission) {
    submission = { key: window.createRequestId(), body };
    state.pendingClose = submission;
    sessionStorage.setItem(`pending-close:${state.selectedId}`, JSON.stringify(submission));
  }
  await performClose(submission);
}

byId('accounts').addEventListener('click', (event) => {
  const button = event.target.closest('[data-account-id]');
  if (button) loadDetail(button.dataset.accountId);
});
byId('refresh').addEventListener('click', () => Promise.all([loadAccounts(), loadCashReport()]));
loadAccounts();
loadCashReport();
setInterval(() => Promise.all([loadAccounts(false), loadCashReport()]), 10000);
