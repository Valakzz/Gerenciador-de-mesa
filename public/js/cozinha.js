const API_BASE_URL = window.location.origin;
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
  highlightedOrders: new Set(),
  notificationMessages: []
};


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

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function createEmptyState(message) {
  return `<div class="empty">${message}</div>`;
}

function renderPedidoCard(pedido) {
  const status = pedido.status || 'pendente';
  const observacao = pedido.observacao ? String(pedido.observacao).trim() : 'Sem observações';
  const mesaLabel = pedido.mesa_numero ? `Mesa ${pedido.mesa_numero}` : `Mesa ${pedido.mesa_id}`;
  const orderId = String(pedido.pedido_cabecalho_id || pedido.id);
  const highlighted = state.highlightedOrders.has(orderId);

  let actions = '';
  if (status === 'pendente') {
    actions = `<button class="btn-primary" data-action="em_preparo" data-id="${pedido.id}">Iniciar preparo</button>`;
  } else if (status === 'em_preparo') {
    actions = `<button class="btn-success" data-action="pronto" data-id="${pedido.id}">Marcar pronto</button>`;
  }

  return `
    <div class="pedido-card${highlighted ? ' new-order' : ''}" data-order-id="${escapeHtml(orderId)}">
      <div class="pedido-header">
        <div><span class="pedido-number">Pedido #${escapeHtml(orderId)}</span><br><span class="mesa">${escapeHtml(mesaLabel)}</span></div>
        <span class="badge ${status}">${escapeHtml(STATUS_LABELS[status] || status)}</span>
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
  const countTotal = document.getElementById('countTotal');

  if (countPending) countPending.textContent = String(grouped.pendente.length);
  if (countPreparing) countPreparing.textContent = String(grouped.em_preparo.length);
  if (countReady) countReady.textContent = String((grouped.pronto || []).length + (grouped.entregue || []).length);
  if (countTotal) countTotal.textContent = String(pedidos.length);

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

async function carregarPedidos() {
  try {
    const response = await apiFetch(`${API_BASE_URL}/pedidos/ativos`, {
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
  const orderId = String(event.pedido_id);
  const message = `Novo pedido #${orderId} recebido para a Mesa ${event.mesa_numero}.`;
  state.notificationMessages = [message, ...state.notificationMessages].slice(0, 5);
  const banner = document.getElementById('orderNotifications');
  banner.textContent = state.notificationMessages.join(' ');
  banner.hidden = false;
  state.highlightedOrders.add(orderId);
  window.setTimeout(() => {
    state.highlightedOrders.delete(orderId);
    renderPedidos();
  }, 15000);
  window.restaurantSounds.enqueue(event);
}

async function pollOrderNotifications() {
  if (state.pollingNotifications) return;
  state.pollingNotifications = true;
  try {
    const cursor = state.notificationCursor === null
      ? ''
      : `?cursor=${encodeURIComponent(state.notificationCursor)}`;
    const response = await apiFetch(`${API_BASE_URL}/pedidos/notificacoes${cursor}`, {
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
    const response = await apiFetch(`${API_BASE_URL}/pedidos/${pedidoId}`, {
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

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const pedidoId = Number(button.dataset.id);
  const nextStatus = button.dataset.action;
  if (!pedidoId || !nextStatus) return;
  atualizarStatusPedido(pedidoId, nextStatus);
});

carregarPedidos();
setInterval(carregarPedidos, 5000);
pollOrderNotifications();
setInterval(pollOrderNotifications, 2000);
