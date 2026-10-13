const API_BASE_URL = window.location.origin;
const state = {
  mesas: [],
  cardapio: [],
  categorias: [],
  mesa: null,
  pedidos: [],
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

function element(id) { return document.getElementById(id); }

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function showMessage(message, type = '') {
  const box = element('message');
  box.textContent = message;
  box.className = `notice ${type}`.trim();
  box.hidden = !message;
}

function setConnection(message, offline = false) {
  const label = element('connectionState');
  label.textContent = message;
  label.style.color = offline ? '#fdb022' : '#a6f4c5';
}

async function api(url, options = {}) {
  const response = await window.apiFetch(url, options);
  if (response.status === 401) {
    sessionStorage.removeItem('restaurantAccessToken');
    const error = new Error('Sessão expirada ou token inválido. Reabra a tela e informe o token do garçom.');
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

function renderTables() {
  const container = element('tables');
  if (!state.mesas.length) {
    container.innerHTML = '<div class="empty">Nenhuma mesa cadastrada.</div>';
    return;
  }
  container.innerHTML = state.mesas.map((mesa) => `
    <button class="mesa ${mesa.status === 'ocupada' ? 'occupied' : 'free'}" type="button" data-table-id="${Number(mesa.id)}">
      <strong>Mesa ${escapeHtml(mesa.numero)}</strong>
      <span>${mesa.status === 'ocupada' ? 'Ocupada' : 'Livre'}</span>
    </button>
  `).join('');
}

async function loadMenu() {
  const [foodsResponse, categoriesResponse] = await Promise.all([
    api(`${API_BASE_URL}/food`),
    api(`${API_BASE_URL}/categorias`)
  ]);
  if (!foodsResponse.ok || !categoriesResponse.ok) throw new Error('Não foi possível carregar o cardápio.');
  state.cardapio = await foodsResponse.json();
  state.categorias = await categoriesResponse.json();
  const filter = element('categoryFilter');
  filter.innerHTML = '<option value="all">Todas as categorias</option>' + state.categorias.map((category) =>
    `<option value="${Number(category.id)}">${escapeHtml(category.nome)}</option>`
  ).join('');
  renderMenu();
}

function renderMenu() {
  const category = element('categoryFilter').value;
  const products = category === 'all'
    ? state.cardapio
    : state.cardapio.filter((product) => String(product.categoria_id) === category);
  element('products').innerHTML = products.length ? products.map((product) => `
    <article class="card product">
      <div><h3>${escapeHtml(product.nome)}</h3><p>${escapeHtml(product.descricao || '')}</p><span class="price">R$ ${Number(product.preco).toFixed(2)}</span></div>
      <button class="primary" type="button" data-add-product="${Number(product.id)}">Adicionar</button>
      <div class="form-grid">
        <textarea maxlength="500" data-note="${Number(product.id)}" placeholder="Observação do item" aria-label="Observação de ${escapeHtml(product.nome)}"></textarea>
        <input type="number" min="1" step="1" value="1" data-quantity="${Number(product.id)}" aria-label="Quantidade de ${escapeHtml(product.nome)}" />
      </div>
    </article>
  `).join('') : '<div class="empty">Nenhum produto nesta categoria.</div>';
}

function storageKey(mesaId) { return `pending-order:${mesaId}`; }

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
  element('retryBox').hidden = !state.pendingSubmission;
  if (state.cart.length) renderCart();
  refreshTableOrders();
}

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
    element('tableStatus').textContent = state.mesa.status === 'ocupada' ? 'Ocupada' : 'Livre';
    setConnection(`Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
  } catch (error) {
    setConnection('Reconectando...', true);
  }
}

function renderOrders() {
  const container = element('currentOrders');
  if (!state.pedidos.length) {
    container.innerHTML = '<div class="empty">Ainda não há pedidos nesta mesa.</div>';
    return;
  }
  container.innerHTML = '<h3>Pedidos da mesa</h3>' + state.pedidos.map((order) => `
    <div class="order-row">
      <div><strong>${escapeHtml(order.comida_nome)}</strong><div class="subtle">${Number(order.quantidade)} × R$ ${Number(order.preco_unitario).toFixed(2)}${order.observacao ? ` · ${escapeHtml(order.observacao)}` : ''}</div></div>
      <span class="status ${escapeHtml(order.status)}">${escapeHtml(STATUS_LABELS[order.status] || order.status)}</span>
    </div>
  `).join('');
}

function addToCart(productId) {
  if (state.pendingSubmission) return showMessage('Reenvie ou confirme o pedido pendente antes de alterar os itens.', 'warning');
  const product = state.cardapio.find((entry) => Number(entry.id) === Number(productId));
  const quantity = Number(element(`quantity-${productId}`)?.value || 1);
  const note = element(`note-${productId}`)?.value.trim() || '';
  if (!product || !Number.isInteger(quantity) || quantity < 1) return showMessage('Informe uma quantidade inteira maior que zero.', 'error');
  if (note.length > 500) return showMessage('A observação pode ter no máximo 500 caracteres.', 'error');
  state.cart.push({ comida_id: Number(product.id), nome: product.nome, quantidade: quantity, observacao: note });
  renderCart();
  element('cartSection').hidden = false;
  showMessage(`${product.nome} adicionado à revisão.`);
}

function renderCart() {
  element('cartCount').textContent = `${state.cart.length} ${state.cart.length === 1 ? 'item' : 'itens'}`;
  element('cart').innerHTML = state.cart.length ? state.cart.map((line, index) => `
    <div class="cart-row">
      <div><strong>${escapeHtml(line.quantidade)} × ${escapeHtml(line.nome)}</strong><div class="subtle">${line.observacao ? escapeHtml(line.observacao) : 'Sem observações'}</div></div>
      <button class="danger" type="button" data-remove-line="${index}" aria-label="Remover ${escapeHtml(line.nome)}" ${state.pendingSubmission ? 'disabled' : ''}>Remover</button>
    </div>
  `).join('') : '<div class="empty">Adicione produtos para revisar o pedido.</div>';
  document.querySelectorAll('[data-add-product]').forEach((button) => { button.disabled = Boolean(state.pendingSubmission); });
  element('sendOrder').textContent = state.pendingSubmission ? 'Reenviar pedido com segurança' : 'Enviar pedido para a cozinha';
  element('sendOrder').disabled = state.submitting || state.cart.length === 0;
}

function createSubmission() {
  if (!state.pendingSubmission) {
    state.pendingSubmission = {
      id: window.createRequestId(),
      body: {
        mesa_id: Number(state.mesa.id),
        itens: state.cart.map(({ comida_id, quantidade, observacao }) => ({ comida_id, quantidade, observacao }))
      }
    };
    sessionStorage.setItem(storageKey(state.mesa.id), JSON.stringify(state.pendingSubmission));
  }
  return state.pendingSubmission;
}

async function submitOrder() {
  if (state.submitting || !state.mesa || !state.cart.length) return;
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
    showMessage('Pedido registrado e enviado para a cozinha.');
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

function returnToTables() {
  state.mesa = null;
  element('tableView').classList.remove('active');
  element('tablesView').classList.add('active');
  element('backButton').hidden = true;
  showMessage('');
  loadTables();
}

element('tables').addEventListener('click', (event) => {
  const button = event.target.closest('[data-table-id]');
  if (!button) return;
  const mesa = state.mesas.find((entry) => Number(entry.id) === Number(button.dataset.tableId));
  if (mesa) showTableView(mesa);
});

element('refreshTables').addEventListener('click', loadTables);
element('backButton').addEventListener('click', returnToTables);
element('showMenu').addEventListener('click', async () => {
  element('menuSection').hidden = false;
  try { await loadMenu(); } catch (error) { showMessage(error.message, 'error'); }
});
element('categoryFilter').addEventListener('change', renderMenu);
element('products').addEventListener('click', (event) => {
  const button = event.target.closest('[data-add-product]');
  if (!button) return;
  const id = Number(button.dataset.addProduct);
  const card = button.closest('.product');
  card.querySelector('[data-quantity]').id = `quantity-${id}`;
  card.querySelector('[data-note]').id = `note-${id}`;
  addToCart(id);
});
element('cart').addEventListener('click', (event) => {
  const button = event.target.closest('[data-remove-line]');
  if (!button || state.submitting) return;
  state.cart.splice(Number(button.dataset.removeLine), 1);
  element('retryBox').hidden = true;
  renderCart();
});
element('sendOrder').addEventListener('click', submitOrder);

document.addEventListener('DOMContentLoaded', loadTables);
setInterval(() => {
  if (state.mesa) refreshTableOrders();
  else loadTables();
}, 5000);
