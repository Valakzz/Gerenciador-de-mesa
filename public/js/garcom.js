const { API_BASE_URL, escapeHtml, formatMoney } = window.AppUtils;
const WAITER_NICKNAME_KEY = 'restaurantWaiterNickname';
const state = {
  mesas: [],
  cardapio: [],
  categorias: [],
  mesa: null,
  pedidos: [],
  meusPedidos: [],
  myOrdersLoading: false,
  notificationCursor: null,
  pollingNotifications: false,
  processedNotificationIds: new Set(),
  readyNotifications: [],
  cart: [],
  pendingSubmission: null,
  submitting: false
};

const STATUS_LABELS = {
  pendente: 'Recebido',
  em_preparo: 'Em preparo',
  pronto: 'Pronto',
  entregue: 'Entregue',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado'
};

// Retorna um elemento da tela pelo identificador.
function element(id) {
  return document.getElementById(id);
}

// Exibe uma mensagem de retorno para o garçom.
function showMessage(message, type = '') {
  const box = element('message');
  box.textContent = message;
  box.className = `notice ${type}`.trim();
  box.hidden = !message;
}

// Atualiza o estado de conexão mostrado no cabeçalho.
function setConnection(message, offline = false) {
  const label = element('connectionState');
  label.textContent = message;
  label.classList.toggle('offline', offline);
  label.classList.toggle('online', !offline);
}

function getWaiterNickname() {
  return element('waiterNickname').value.trim();
}

// Faz uma chamada à API e converte respostas de autenticação em erros claros.
async function api(url, options = {}) {
  const response = await window.apiFetch(url, options);
  if (response.status === 401) {
    const error = new Error('Token inválido. Recarregue a tela e informe o token do garçom.');
    error.status = response.status;
    throw error;
  }
  if (response.status === 403) {
    const error = new Error('Seu perfil não tem permissão para esta operação.');
    error.status = response.status;
    throw error;
  }
  return response;
}

// Busca as mesas disponíveis e atualiza a lista na tela.
async function loadTables() {
  const container = element('tables');
  try {
    const response = await api(`${API_BASE_URL}/mesas`);
    if (!response.ok) throw new Error(`Falha ao carregar mesas (${response.status})`);
    state.mesas = await response.json();
    renderTables();
    setConnection('Conectado');
  } catch (error) {
    container.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
    setConnection('Sem conexão', true);
  }
}

// Renderiza as mesas e indica visualmente se estão ocupadas ou livres.
function tableVisualState(mesa) {
  return mesa.estado_visual || (mesa.status === 'ocupada' ? 'ocupada' : 'livre');
}

function tableStateLabel(mesa) {
  return {
    livre: 'Livre',
    ocupada: 'Ocupada',
    inativa: 'Parada 30+ min',
    fechamento_pendente: mesa.conta_impressa ? 'Conta impressa' : 'Pagamento parcial'
  }[tableVisualState(mesa)] || 'Livre';
}

function renderTables() {
  const container = element('tables');
  if (!state.mesas.length) {
    container.innerHTML = '<div class="empty">Nenhuma mesa cadastrada.</div>';
    return;
  }
  const areas = { salao: 'Salão', varanda: 'Varanda', areia: 'Pé na areia' };
  const renderTable = (mesa) => {
    const visualState = tableVisualState(mesa);
    const stateLabel = tableStateLabel(mesa);
    const minutes = mesa.minutos_sem_pedido;
    const detail = visualState === 'livre'
      ? 'Toque para abrir'
      : minutes === null || minutes === undefined ? 'Com pedidos' : `Último pedido há ${Number(minutes)} min`;
    return `
    <button class="mesa mesa-estado-${visualState}" type="button" data-table-id="${Number(mesa.id)}"
      aria-label="Mesa ${escapeHtml(mesa.numero)}, ${escapeHtml(stateLabel)}">
      <span class="mesa-topo">
        <span class="mesa-num"><small>Mesa</small>${escapeHtml(mesa.numero)}</span>
        <span class="mesa-selo">${escapeHtml(stateLabel)}</span>
      </span>
      <span class="mesa-detalhe">${escapeHtml(detail)}</span>
    </button>
  `;
  };
  container.innerHTML = Object.keys(areas).map((area) => {
    const tables = state.mesas.filter((mesa) => (areas[mesa.area] ? mesa.area : 'salao') === area);
    if (!tables.length) return '';
    const free = tables.filter((mesa) => mesa.estado_visual === 'livre').length;
    return `
    <section class="mesas-area">
      <h3 class="mesas-area-titulo">${areas[area]} <small>${free} de ${tables.length} livres</small></h3>
      <div class="mesas-area-grid">${tables.map(renderTable).join('')}</div>
    </section>
  `;
  }).join('');
}

// Carrega produtos e categorias e prepara o filtro do cardápio.
async function loadMenu() {
  const [foodsResponse, categoriesResponse] = await Promise.all([
    api(`${API_BASE_URL}/food`),
    api(`${API_BASE_URL}/categorias`)
  ]);
  if (!foodsResponse.ok || !categoriesResponse.ok) throw new Error('Não foi possível carregar o cardápio.');
  state.cardapio = await foodsResponse.json();
  state.categorias = await categoriesResponse.json();
  const filter = element('categoryFilter');
  const selected = filter.value;
  filter.innerHTML = '<option value="all">Todas as categorias</option>' + state.categorias.map((category) =>
    `<option value="${Number(category.id)}">${escapeHtml(category.nome)}</option>`
  ).join('');
  if ([...filter.options].some((option) => option.value === selected)) filter.value = selected;
  renderMenu();
}

// Renderiza os produtos conforme a categoria selecionada.
function renderMenu() {
  const category = element('categoryFilter').value;
  const products = category === 'all'
    ? state.cardapio
    : state.cardapio.filter((product) => String(product.categoria_id) === category);
  element('products').innerHTML = products.length ? products.map((product) => {
    const unavailable = product.disponivel === false;
    return `
    <article class="card product ${unavailable ? 'unavailable' : ''} ${product.foto_url ? 'has-photo' : ''}" data-unavailable="${unavailable}">
      ${product.foto_url ? `<img class="product-photo" src="${escapeHtml(product.foto_url)}" alt="" loading="lazy">` : ''}
      <div><h3>${escapeHtml(product.nome)}</h3><p>${escapeHtml(product.descricao || '')}</p>
        <span class="price">${formatMoney(product.preco)}</span>
        ${unavailable ? '<span class="product-unavailable">Indisponível</span>'
          : (product.estoque_disponivel !== null && product.estoque_disponivel !== undefined && product.estoque_disponivel <= 5
            ? `<span class="product-stock-low">Restam ${Math.floor(product.estoque_disponivel)}</span>` : '')}
      </div>
      <button class="primary" type="button" data-add-product="${Number(product.id)}" ${unavailable ? 'disabled' : ''}>${unavailable ? 'Indisponível' : 'Adicionar'}</button>
      <div class="form-grid">
        <textarea rows="2" maxlength="500" data-note="${Number(product.id)}" placeholder="Observação do item" aria-label="Observação de ${escapeHtml(product.nome)}"></textarea>
        <div class="quantity-control">
          <span>Quantidade</span>
          <div class="quantity-stepper">
            <button class="quantity-step" type="button" data-quantity-change="-1" aria-label="Diminuir quantidade de ${escapeHtml(product.nome)}">−</button>
            <input type="number" min="1" step="1" value="1" inputmode="numeric" data-quantity="${Number(product.id)}" aria-label="Quantidade de ${escapeHtml(product.nome)}" />
            <button class="quantity-step" type="button" data-quantity-change="1" aria-label="Aumentar quantidade de ${escapeHtml(product.nome)}">+</button>
          </div>
        </div>
      </div>
    </article>
  `;
  }).join('') : '<div class="empty">Nenhum produto nesta categoria.</div>';
}

// Gera a chave de sessão usada para preservar o envio pendente de cada mesa.
function storageKey(mesaId) {
  return `pending-order:${mesaId}`;
}

// Abre os detalhes da mesa e restaura um pedido que ainda aguarda confirmação.
async function showTableView(mesa) {
  state.mesa = mesa;
  state.cart = [];
  state.pendingSubmission = null;
  const saved = sessionStorage.getItem(storageKey(mesa.id));
  if (saved) {
    let pending;
    try {
      pending = JSON.parse(saved);
      if (pending.body?.mesa_id !== Number(mesa.id) || !pending.body?.itens?.length) throw new Error('invalid saved order');
      state.pendingSubmission = pending;
    } catch {
      sessionStorage.removeItem(storageKey(mesa.id));
      pending = null;
    }
    if (pending) {
      try { await loadMenu(); } catch { /* Keep the persisted submission available for a safe retry. */ }
      state.cart = pending.body.itens.map((item) => ({
        ...item,
        nome: state.cardapio.find((product) => Number(product.id) === Number(item.comida_id))?.nome || `Produto ${item.comida_id}`
      }));
    }
  }
  element('tablesView').classList.remove('active');
  element('tableView').classList.add('active');
  element('backButton').hidden = false;
  element('selectedTableTitle').textContent = `Mesa ${mesa.numero}`;
  element('menuSection').hidden = true;
  element('cartSection').hidden = state.cart.length === 0;
  element('tableView').classList.toggle('has-cart-footer', state.cart.length > 0);
  element('retryBox').hidden = !state.pendingSubmission;
  if (state.cart.length) renderCart();
  refreshTableOrders();
}

// Atualiza os dados da mesa e os pedidos já registrados.
async function refreshTableOrders() {
  if (!state.mesa) return;
  try {
    const [tablesResponse, ordersResponse] = await Promise.all([
      api(`${API_BASE_URL}/mesas`),
      api(`${API_BASE_URL}/pedidos/${Number(state.mesa.id)}`)
    ]);
    if (!tablesResponse.ok || !ordersResponse.ok) throw new Error('Falha ao atualizar a mesa.');
    state.mesas = await tablesResponse.json();
    state.mesa = state.mesas.find((table) => Number(table.id) === Number(state.mesa.id)) || state.mesa;
    state.pedidos = await ordersResponse.json();
    renderOrders();
    element('tableStatus').textContent = tableStateLabel(state.mesa);
    element('tableStatus').dataset.estado = tableVisualState(state.mesa);
    setConnection(`Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
  } catch (error) {
    setConnection('Reconectando...', true);
  }
}

// Exibe os pedidos da mesa com seus itens, observações e status.
function renderOrders() {
  const container = element('currentOrders');
  if (!state.pedidos.length) {
    container.innerHTML = '<div class="empty">Ainda não há pedidos nesta mesa.</div>';
    return;
  }
  container.innerHTML = '<h3>Pedidos da mesa</h3>' + state.pedidos.map((order) => `
    <div class="order-row">
      <div><strong>${escapeHtml(order.comida_nome)}</strong><div class="subtle">${Number(order.quantidade)} × ${formatMoney(order.preco_unitario)}${order.observacao ? ` · ${escapeHtml(order.observacao)}` : ''}</div></div>
      ${order.status === 'pronto'
        ? `<button class="status ready-delivery" type="button" data-deliver-order="${Number(order.id)}">Pronto · Confirmar entrega</button>`
        : `<span class="status ${escapeHtml(order.status)}">${escapeHtml(STATUS_LABELS[order.status] || order.status)}</span>`}
    </div>
  `).join('');
}

function renderMyOrders() {
  const host = element('myOrders');
  const groups = new Map();
  state.meusPedidos.forEach((item) => {
    const key = Number(item.pedido_cabecalho_id);
    if (!groups.has(key)) groups.set(key, { id: key, tableId: Number(item.mesa_id), tableNumber: item.mesa_numero, createdAt: item.criado_em, items: [] });
    groups.get(key).items.push(item);
  });

  const orders = [...groups.values()].map((order) => {
    const statuses = order.items.map((item) => item.status);
    order.status = statuses.includes('pronto') ? 'pronto'
      : statuses.includes('em_preparo') ? 'em_preparo'
        : statuses.includes('pendente') ? 'pendente' : 'entregue';
    return order;
  }).sort((a, b) => {
    const priority = { pronto: 0, em_preparo: 1, pendente: 2, entregue: 3 };
    return priority[a.status] - priority[b.status] || new Date(b.createdAt) - new Date(a.createdAt);
  });

  if (!orders.length) {
    host.innerHTML = '<div class="empty">Você ainda não registrou pedidos.</div>';
    return;
  }
  host.innerHTML = orders.map((order) => `
    <article class="my-order-card ${order.status}">
      <div class="my-order-heading">
        <strong>Pedido #${order.id} · Mesa ${escapeHtml(order.tableNumber)}</strong>
        <span class="status ${order.status}">${escapeHtml(STATUS_LABELS[order.status] || order.status)}</span>
      </div>
      <div class="subtle">Horário: ${escapeHtml(formatOrderTime(order.createdAt))}</div>
      <ul>${order.items.map((item) =>
        `<li>${escapeHtml(item.quantidade)} × ${escapeHtml(item.comida_nome)} <span class="status ${escapeHtml(item.status)}">${escapeHtml(STATUS_LABELS[item.status] || item.status)}</span>${item.status === 'pronto' ? ` <button type="button" class="status ready-delivery" data-deliver-order="${Number(item.id)}">Confirmar entrega</button>` : ''}</li>`
      ).join('')}</ul>
      <button type="button" class="secondary" data-open-order-table="${order.tableId}">Abrir mesa ${escapeHtml(order.tableNumber)}</button>
    </article>
  `).join('');
}

function formatOrderTime(value) {
  if (!value) return 'Sem horário';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Sem horário'
    : date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

async function loadMyOrders() {
  if (state.myOrdersLoading) return;
  state.myOrdersLoading = true;
  try {
    const response = await api(`${API_BASE_URL}/pedidos/meus`);
    if (!response.ok) throw new Error(`Falha ao carregar seus pedidos (${response.status})`);
    const orders = await response.json();
    const readyOrderIds = new Set(orders
      .filter((order) => order.status === 'pronto')
      .map((order) => Number(order.pedido_cabecalho_id)));
    const readyCount = element('myOrdersReadyCount');
    readyCount.textContent = readyOrderIds.size
      ? `${readyOrderIds.size} ${readyOrderIds.size === 1 ? 'pedido pronto' : 'pedidos prontos'}`
      : '';
    readyCount.hidden = readyOrderIds.size === 0;
    state.meusPedidos = orders;
    renderMyOrders();
    element('myOrdersUpdated').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  } catch (error) {
    element('myOrders').innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
    element('myOrdersUpdated').textContent = 'Falha ao atualizar';
  } finally {
    state.myOrdersLoading = false;
  }
}

function showReadyOrderNotification(event) {
  const text = event.tipo === 'pedido_gerenciador'
    ? `🔔 O gerenciador lançou o pedido #${event.pedido_id} na Mesa ${event.mesa_numero}.`
    : `✅ Pedido #${event.pedido_id} da Mesa ${event.mesa_numero} está pronto para entrega!`;
  state.readyNotifications = [text, ...state.readyNotifications].slice(0, 5);
  const banner = element('readyOrderNotifications');
  banner.textContent = state.readyNotifications.join(' ');
  banner.hidden = false;
  window.restaurantSounds.enqueue(event);
}

async function pollOrderNotifications() {
  if (state.pollingNotifications) return;
  state.pollingNotifications = true;
  try {
    const cursor = state.notificationCursor === null
      ? ''
      : `?cursor=${encodeURIComponent(state.notificationCursor)}`;
    const response = await api(`${API_BASE_URL}/pedidos/notificacoes${cursor}`);
    if (!response.ok) throw new Error(`Falha ao consultar notificações (${response.status})`);
    const payload = await response.json();
    state.notificationCursor = String(payload.cursor);
    let hasReadyOrders = false;
    for (const event of payload.events || []) {
      const eventId = String(event.id);
      if (state.processedNotificationIds.has(eventId)) continue;
      state.processedNotificationIds.add(eventId);
      if (state.processedNotificationIds.size > 2000) {
        state.processedNotificationIds.delete(state.processedNotificationIds.values().next().value);
      }
      showReadyOrderNotification(event);
      hasReadyOrders = true;
    }
    if (hasReadyOrders) await loadMyOrders();
  } catch (error) {
    console.error(error);
  } finally {
    state.pollingNotifications = false;
  }
}

async function deliverOrder(itemId) {
  try {
    const response = await api(`${API_BASE_URL}/pedidos/${itemId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'entregue' })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Não foi possível confirmar a entrega.');
    await Promise.all([loadMyOrders(), refreshTableOrders()]);
    showMessage('Pedido marcado como entregue.');
  } catch (error) {
    showMessage(error.message, 'error');
  }
}

// Valida e adiciona ao pedido a quantidade escolhida para o produto.
function addToCart(productId, quantityValue, noteValue) {
  if (state.pendingSubmission) {
    showMessage('Reenvie ou confirme o pedido pendente antes de alterar os itens.', 'warning');
    return false;
  }
  const product = state.cardapio.find((entry) => Number(entry.id) === Number(productId));
  const quantity = Number(quantityValue);
  const note = noteValue.trim();
  if (!product || !Number.isInteger(quantity) || quantity < 1) {
    showMessage('Informe uma quantidade inteira maior que zero.', 'error');
    return false;
  }
  if (note.length > 500) {
    showMessage('A observação pode ter no máximo 500 caracteres.', 'error');
    return false;
  }
  if (product.disponivel === false) {
    showMessage(`${product.nome} está indisponível (sem estoque).`, 'error');
    return false;
  }
  if (product.estoque_disponivel !== null && product.estoque_disponivel !== undefined) {
    const inCart = state.cart.filter((line) => line.comida_id === Number(product.id))
      .reduce((total, line) => total + line.quantidade, 0);
    if (inCart + quantity > Math.floor(product.estoque_disponivel)) {
      showMessage(`Estoque insuficiente de ${product.nome}: restam ${Math.floor(product.estoque_disponivel)}.`, 'error');
      return false;
    }
  }
  const existingLine = state.cart.find((line) =>
    line.comida_id === Number(product.id) && line.observacao === note);
  if (existingLine) existingLine.quantidade += quantity;
  else state.cart.push({ comida_id: Number(product.id), nome: product.nome, quantidade: quantity, observacao: note });
  renderCart();
  showMessage(`${product.nome} adicionado à revisão.`);
  return true;
}

// Atualiza o resumo do pedido e bloqueia alterações durante uma tentativa pendente.
function renderCart() {
  element('cartSection').hidden = state.cart.length === 0;
  element('tableView').classList.toggle('has-cart-footer', state.cart.length > 0);
  const totalQuantity = state.cart.reduce((total, line) => total + line.quantidade, 0);
  element('cartCount').textContent = `${totalQuantity} ${totalQuantity === 1 ? 'item' : 'itens'}`;
  element('cart').innerHTML = state.cart.length ? state.cart.map((line, index) => `
    <div class="cart-row">
      <div><strong>${escapeHtml(line.quantidade)} × ${escapeHtml(line.nome)}</strong><div class="subtle">${line.observacao ? escapeHtml(line.observacao) : 'Sem observações'}</div></div>
      <button class="danger" type="button" data-remove-line="${index}" aria-label="Remover ${escapeHtml(line.nome)}" ${state.pendingSubmission ? 'disabled' : ''}>Remover</button>
    </div>
  `).join('') : '<div class="empty">Adicione produtos para revisar o pedido.</div>';
  document.querySelectorAll('[data-add-product], [data-quantity-change], [data-quantity], [data-note]')
    .forEach((control) => {
      control.disabled = Boolean(state.pendingSubmission) || control.closest('.product')?.dataset.unavailable === 'true';
    });
  element('sendOrder').textContent = state.pendingSubmission ? 'Reenviar pedido com segurança' : 'Enviar pedido';
  element('sendOrder').disabled = state.submitting || state.cart.length === 0;
}

// Cria e persiste os dados idempotentes para permitir uma tentativa segura de reenvio.
function createSubmission() {
  if (!state.pendingSubmission) {
    state.pendingSubmission = {
      id: window.createRequestId(),
      body: {
        mesa_id: Number(state.mesa.id),
        garcom_nickname: getWaiterNickname(),
        itens: state.cart.map(({ comida_id, quantidade, observacao }) => ({ comida_id, quantidade, observacao }))
      }
    };
    sessionStorage.setItem(storageKey(state.mesa.id), JSON.stringify(state.pendingSubmission));
  }
  return state.pendingSubmission;
}

// Envia o pedido para a API e preserva os dados quando o resultado é incerto.
async function submitOrder() {
  if (state.submitting || !state.mesa || !state.cart.length) return;
  const nickname = state.pendingSubmission?.body?.garcom_nickname || getWaiterNickname();
  if (!nickname) {
    showMessage('Informe seu apelido antes de enviar o pedido.', 'error');
    element('waiterNickname').focus();
    return;
  }
  state.submitting = true;
  renderCart();
  const submission = createSubmission();
  try {
    const response = await api(`${API_BASE_URL}/pedidos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': submission.id },
      body: JSON.stringify(submission.body)
    });
    const data = await response.json();
    if (!response.ok) {
      const error = new Error(data.error || 'O servidor recusou o pedido.');
      error.status = response.status;
      throw error;
    }
    state.cart = [];
    sessionStorage.removeItem(storageKey(state.mesa.id));
    state.pendingSubmission = null;
    element('retryBox').hidden = true;
    element('menuSection').hidden = true;
    renderCart();
    // Só fala em cozinha quando algum item tem preparo; bebidas prontas já saem entregues.
    const toKitchen = (data.pedidos || []).some((item) => item.status === 'pendente');
    showMessage(toKitchen ? 'Pedido registrado e enviado para a cozinha.' : 'Pedido registrado.');
    loadMenu().catch(() => {});
    await refreshTableOrders();
  } catch (error) {
    if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
      sessionStorage.removeItem(storageKey(state.mesa.id));
      state.pendingSubmission = null;
      element('retryBox').hidden = true;
    } else {
      element('retryBox').hidden = false;
    }
    showMessage(error.message || 'Falha no envio. O conteúdo e a chave foram mantidos para uma tentativa segura.', 'error');
  } finally {
    state.submitting = false;
    renderCart();
  }
}

// Fecha os detalhes da mesa e retorna à lista de mesas.
function returnToTables() {
  state.mesa = null;
  element('tableView').classList.remove('active');
  element('tableView').classList.remove('has-cart-footer');
  element('tablesView').classList.add('active');
  element('backButton').hidden = true;
  showMessage('');
  loadTables();
}

// Abre a mesa selecionada na lista.
element('tables').addEventListener('click', (event) => {
  const button = event.target.closest('[data-table-id]');
  if (!button) return;
  const mesa = state.mesas.find((entry) => Number(entry.id) === Number(button.dataset.tableId));
  if (mesa) showTableView(mesa);
});

element('myOrders').addEventListener('click', async (event) => {
  const deliveryButton = event.target.closest('[data-deliver-order]');
  if (deliveryButton) {
    await deliverOrder(Number(deliveryButton.dataset.deliverOrder));
    return;
  }
  const tableButton = event.target.closest('[data-open-order-table]');
  if (!tableButton) return;
  const mesaId = Number(tableButton.dataset.openOrderTable);
  const mesa = state.mesas.find((entry) => Number(entry.id) === mesaId);
  if (mesa) showTableView(mesa);
  else {
    await loadTables();
    const refreshedMesa = state.mesas.find((entry) => Number(entry.id) === mesaId);
    if (refreshedMesa) showTableView(refreshedMesa);
  }
});

element('currentOrders').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-deliver-order]');
  if (button) await deliverOrder(Number(button.dataset.deliverOrder));
});

// Registra as ações da tela para atualizar mesas, cardápio e pedido.
element('refreshTables').addEventListener('click', loadTables);
element('backButton').addEventListener('click', returnToTables);
element('showMenu').addEventListener('click', async () => {
  element('menuSection').hidden = false;
  try { await loadMenu(); } catch (error) { showMessage(error.message, 'error'); }
});
element('categoryFilter').addEventListener('change', renderMenu);
element('products').addEventListener('click', (event) => {
  const card = event.target.closest('.product');
  if (!card) return;
  const quantity = card.querySelector('[data-quantity]');
  const quantityButton = event.target.closest('[data-quantity-change]');
  if (quantityButton) {
    const currentQuantity = Number(quantity.value);
    const safeQuantity = Number.isInteger(currentQuantity) && currentQuantity >= 1 ? currentQuantity : 1;
    quantity.value = String(Math.max(1, safeQuantity + Number(quantityButton.dataset.quantityChange)));
    return;
  }
  const button = event.target.closest('[data-add-product]');
  if (!button) return;
  const id = Number(button.dataset.addProduct);
  const note = card.querySelector('[data-note]');
  if (addToCart(id, quantity.value, note.value)) quantity.value = '1';
});
element('cart').addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove-line]');
  if (!button || state.submitting) return;
  state.cart.splice(Number(button.dataset.removeLine), 1);
  element('retryBox').hidden = true;
  renderCart();
});
element('sendOrder').addEventListener('click', submitOrder);
element('waiterNickname').value = sessionStorage.getItem(WAITER_NICKNAME_KEY) || '';

// Atualiza mesas e pedidos periodicamente para refletir os estados da cozinha sem recarga manual.
document.addEventListener('DOMContentLoaded', () => {
  loadTables();
  loadMyOrders();
  pollOrderNotifications();
});
// Atualiza quando o servidor avisa de mudanças (SSE), com verificação de segurança periódica.
window.subscribeToChanges((scopes = []) => {
  // Produto novo/alterado no estoque: atualiza o cardápio do garçom na hora.
  if (scopes.includes('cardapio') && state.cardapio.length) {
    loadMenu().catch((error) => console.error('Não foi possível atualizar o cardápio:', error));
  }
  if (state.mesa) refreshTableOrders();
  else loadTables();
  loadMyOrders();
  pollOrderNotifications();
});
