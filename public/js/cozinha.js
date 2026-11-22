const { API_BASE_URL, escapeHtml } = window.AppUtils;
const STATUS_LABELS = {
  pendente: 'Pendente',
  em_preparo: 'Em preparo',
  pronto: 'Pronto',
  entregue: 'Entregue',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado'
};

const state = {
  pedidos: [],
  lastUpdatedAt: null,
  notificationCursor: null,
  pollingNotifications: false,
  processedNotificationIds: new Set(),
  isAdmin: false
};

const CANCELABLE_STATUSES = new Set(['pendente', 'em_preparo', 'pronto', 'entregue']);


function setStatusBadge(text, isOffline = false) {
  const badge = document.getElementById('statusBadge');
  if (!badge) return;
  badge.textContent = text;
  badge.classList.toggle('offline', isOffline);
}

function showAccessDenied() {
  const el = document.getElementById('accessDenied');
  if (el) el.classList.add('visible');
}

function getRoleHeader() {
  return { 'Content-Type': 'application/json' };
}

function formatHorario(value) {
  if (!value) return 'Sem horário';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function formatDateTime(value) {
  if (!value) return 'Sem horário';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function createEmptyState(message) {
  return `<div class="empty">${message}</div>`;
}

function renderPedidoCard(pedido) {
  const status = pedido.status || 'pendente';
  const observacao = pedido.observacao ? String(pedido.observacao).trim() : 'Sem observações';
  const mesaLabel = pedido.mesa_numero ? `Mesa ${pedido.mesa_numero}` : `Mesa ${pedido.mesa_id}`;
  const orderId = String(pedido.pedido_cabecalho_id || pedido.id);

  let actions = '';
  if (status === 'pendente') {
    actions = `<button class="btn-primary" data-action="em_preparo" data-id="${pedido.id}">Iniciar preparo</button>`;
  } else if (status === 'em_preparo') {
    actions = `<button class="btn-success" data-action="pronto" data-id="${pedido.id}">Marcar pronto</button>`;
  }

  const cancelButton = state.isAdmin && CANCELABLE_STATUSES.has(status)
    ? `<button class="cancel-item" type="button" data-cancel-id="${pedido.id}" title="Cancelar item" aria-label="Cancelar ${escapeHtml(pedido.comida_nome || 'item')} do pedido #${escapeHtml(orderId)}">×</button>`
    : '';

  return `
    <div class="pedido-card" data-order-id="${escapeHtml(orderId)}">
      <div class="pedido-header">
        <div><span class="pedido-number">Pedido #${escapeHtml(orderId)}</span><br><span class="mesa">${escapeHtml(mesaLabel)}</span></div>
        <div class="pedido-header-right">
          <span class="badge ${status}">${escapeHtml(STATUS_LABELS[status] || status)}</span>
          ${cancelButton}
        </div>
      </div>
      <div class="pedido-item">${escapeHtml(pedido.comida_nome || 'Produto')}</div>
      <div class="pedido-meta">
        Quantidade: ${escapeHtml(pedido.quantidade)} · Recebido: ${escapeHtml(formatHorario(pedido.criado_em))}
      </div>
      <div class="observacao"><strong>Obs:</strong> ${escapeHtml(observacao)}</div>
      <div class="actions">${actions}</div>
    </div>
  `;
}

function renderPedidos() {
  const pedidos = state.pedidos || [];
  const grouped = {
    pendente: [],
    em_preparo: [],
    pronto: [],
    entregue: [],
    finalizado: [],
    cancelado: []
  };

  pedidos.forEach((pedido) => {
    const status = pedido.status || 'pendente';
    if (!grouped[status]) grouped[status] = [];
    grouped[status].push(pedido);
  });

  const listIds = {
    pendingList: grouped.pendente,
    preparingList: grouped.em_preparo,
    readyList: grouped.pronto.concat(grouped.entregue)
  };

  const countPending = document.getElementById('countPending');
  const countPreparing = document.getElementById('countPreparing');
  const countReady = document.getElementById('countReady');

  if (countPending) countPending.textContent = String(grouped.pendente.length);
  if (countPreparing) countPreparing.textContent = String(grouped.em_preparo.length);
  if (countReady) countReady.textContent = String((grouped.pronto || []).length + (grouped.entregue || []).length);

  document.getElementById('pendingList').innerHTML = listIds.pendingList.length
    ? listIds.pendingList.map(renderPedidoCard).join('')
    : createEmptyState('Nenhum pedido pendente');

  document.getElementById('preparingList').innerHTML = listIds.preparingList.length
    ? listIds.preparingList.map(renderPedidoCard).join('')
    : createEmptyState('Nenhum pedido em preparo');

  document.getElementById('readyList').innerHTML = listIds.readyList.length
    ? listIds.readyList.map(renderPedidoCard).join('')
    : createEmptyState('Nenhum pedido pronto');
}

/** "Pedidos hoje": todos os pedidos lançados no dia, não só os que estão na tela. */
async function carregarTotalDoDia() {
  try {
    const response = await window.apiFetch(`${API_BASE_URL}/pedidos/resumo-dia`, { method: 'GET', headers: getRoleHeader() });
    if (!response.ok) return;
    const payload = await response.json();
    const countTotal = document.getElementById('countTotal');
    if (countTotal) countTotal.textContent = String(payload.total_pedidos ?? 0);
  } catch (error) {
    console.error(error);
  }
}

async function carregarPedidos() {
  carregarTotalDoDia();
  try {
    const response = await window.apiFetch(`${API_BASE_URL}/pedidos/ativos`, {
      method: 'GET',
      headers: getRoleHeader()
    });

    if (response.status === 403) {
      showAccessDenied();
      setStatusBadge('Acesso negado', true);
      return;
    }

    if (!response.ok) {
      throw new Error(`Falha ao carregar pedidos: ${response.status}`);
    }

    const pedidos = await response.json();
    state.pedidos = Array.isArray(pedidos) ? pedidos : [];
    state.lastUpdatedAt = new Date();
    renderPedidos();
    setStatusBadge(`Atualizado às ${state.lastUpdatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
  } catch (error) {
    console.error(error);
    setStatusBadge('Reconectando...', true);
  }
}

function showOrderNotification(event) {
  // Sem faixa de texto: o cartão pendente já fica pulsando até alguém iniciar o preparo.
  window.restaurantSounds.enqueue(event);
}

async function pollOrderNotifications() {
  if (state.pollingNotifications) return;
  state.pollingNotifications = true;
  try {
    const cursor = state.notificationCursor === null
      ? ''
      : `?cursor=${encodeURIComponent(state.notificationCursor)}`;
    const response = await window.apiFetch(`${API_BASE_URL}/pedidos/notificacoes${cursor}`, {
      method: 'GET',
      headers: getRoleHeader()
    });
    if (response.status === 403) {
      showAccessDenied();
      setStatusBadge('Acesso negado', true);
      return;
    }
    if (!response.ok) throw new Error(`Falha ao consultar notificações: ${response.status}`);
    const payload = await response.json();
    state.notificationCursor = String(payload.cursor);
    let hasNewOrders = false;
    for (const event of payload.events || []) {
      const eventId = String(event.id);
      if (state.processedNotificationIds.has(eventId)) continue;
      state.processedNotificationIds.add(eventId);
      if (state.processedNotificationIds.size > 2000) {
        state.processedNotificationIds.delete(state.processedNotificationIds.values().next().value);
      }
      showOrderNotification(event);
      hasNewOrders = true;
    }
    if (hasNewOrders) await carregarPedidos();
  } catch (error) {
    console.error(error);
  } finally {
    state.pollingNotifications = false;
  }
}

async function atualizarStatusPedido(pedidoId, novoStatus) {
  if (!pedidoId) return;

  try {
    const response = await window.apiFetch(`${API_BASE_URL}/pedidos/${pedidoId}`, {
      method: 'PUT',
      headers: getRoleHeader(),
      body: JSON.stringify({ status: novoStatus })
    });

    if (response.status === 403) {
      showAccessDenied();
      setStatusBadge('Acesso negado', true);
      return;
    }

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || 'Erro ao atualizar status do pedido');
    }

    await carregarPedidos();
  } catch (error) {
    console.error(error);
    alert(error.message || 'Erro ao atualizar pedido');
  }
}

async function cancelarItem(pedidoId) {
  const pedido = state.pedidos.find((item) => Number(item.id) === pedidoId);
  const nome = pedido?.comida_nome || 'este item';
  const mesa = pedido?.mesa_numero ? ` da Mesa ${pedido.mesa_numero}` : '';
  if (!window.confirm(`Cancelar ${nome}${mesa}?`)) return;
  try {
    const response = await window.apiFetch(`${API_BASE_URL}/pedidos/${pedidoId}`, {
      method: 'DELETE',
      headers: getRoleHeader()
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || 'Erro ao cancelar o item');
    await carregarPedidos();
  } catch (error) {
    console.error(error);
    alert(error.message || 'Erro ao cancelar o item');
  }
}

/** Só o admin vê o "×" de cancelar na cozinha. */
async function carregarSessao() {
  try {
    const response = await window.apiFetch(`${API_BASE_URL}/sessao`, { method: 'GET', headers: getRoleHeader() });
    if (!response.ok) return;
    const payload = await response.json();
    state.isAdmin = payload.perfil === 'admin';
    if (state.isAdmin) renderPedidos();
  } catch (error) {
    console.error(error);
  }
}

document.addEventListener('click', (event) => {
  const cancelButton = event.target.closest('[data-cancel-id]');
  if (cancelButton) {
    const pedidoId = Number(cancelButton.dataset.cancelId);
    if (pedidoId) cancelarItem(pedidoId);
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const pedidoId = Number(button.dataset.id);
  const nextStatus = button.dataset.action;
  if (!pedidoId || !nextStatus) return;
  atualizarStatusPedido(pedidoId, nextStatus);
});

carregarSessao();
carregarPedidos();
pollOrderNotifications();
// Atualiza quando o servidor avisa de mudanças (SSE), com verificação de segurança periódica.
window.subscribeToChanges(() => Promise.all([carregarPedidos(), pollOrderNotifications()]));
