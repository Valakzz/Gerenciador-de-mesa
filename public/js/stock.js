(function () {
  const apiBaseUrl = window.location.origin;
  const host = document.getElementById('inventoryItems');
  const form = document.getElementById('inventoryCreateForm');
  let items = [];
  let searchTimer = null;

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function showMessage(text, type = '') {
    const message = document.getElementById('inventoryMessage');
    message.textContent = text;
    message.className = `notice ${type}`.trim();
    message.hidden = !text;
  }

  async function request(url, options = {}) {
    const response = await window.apiFetch(url, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Falha na operação (${response.status})`);
    return body;
  }

  async function loadItems() {
    try {
      const query = document.getElementById('inventorySearch').value.trim();
      items = await request(`${apiBaseUrl}/estoque${query ? `?q=${encodeURIComponent(query)}` : ''}`);
      renderItems();
    } catch (error) {
      host.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
      showMessage(error.message, 'error');
    }
  }

  function renderItems() {
    if (!items.length) {
      host.innerHTML = '<div class="empty">Nenhum item de estoque encontrado.</div>';
      return;
    }
    host.innerHTML = items.map((item) => `
      <article class="inventory-item ${item.estoque_baixo ? 'low-stock' : ''}">
        <div class="inventory-item-heading">
          <div><h3>${escapeHtml(item.nome)}</h3><span class="muted">${escapeHtml(item.categoria || 'Sem categoria')}</span></div>
          ${item.estoque_baixo ? '<strong class="inventory-low-label">Estoque baixo</strong>' : ''}
        </div>
        <div class="inventory-balance"><strong>${escapeHtml(item.quantidade)} ${escapeHtml(item.unidade_medida)}</strong><span class="muted">Mínimo: ${escapeHtml(item.quantidade_minima)}</span></div>
        ${item.descricao ? `<p>${escapeHtml(item.descricao)}</p>` : ''}
        <form class="inventory-edit-form" data-edit-item="${Number(item.id)}">
          <label>Nome<input name="nome" value="${escapeHtml(item.nome)}" maxlength="120" required></label>
          <label>Unidade<input name="unidade_medida" value="${escapeHtml(item.unidade_medida)}" maxlength="40" required></label>
          <label>Categoria<input name="categoria" value="${escapeHtml(item.categoria || '')}" maxlength="80"></label>
          <label>Quantidade mínima<input name="quantidade_minima" type="number" min="0" step="0.001" value="${Number(item.quantidade_minima)}" required></label>
          <label class="inventory-description">Descrição<textarea name="descricao" maxlength="500" rows="2">${escapeHtml(item.descricao || '')}</textarea></label>
          <button class="secondary" type="submit">Salvar dados</button>
        </form>
        <form class="inventory-movement-form" data-move-item="${Number(item.id)}">
          <label>Operação<select name="tipo"><option value="entrada">Entrada</option><option value="saida">Saída</option><option value="ajuste">Corrigir saldo para</option></select></label>
          <label>Quantidade<input name="quantidade" type="number" min="0.001" step="0.001" required></label>
          <button class="primary" type="submit">Registrar movimentação</button>
        </form>
        <details class="inventory-history" data-history-item="${Number(item.id)}">
          <summary>Ver movimentações</summary><div class="inventory-history-list">Abra para carregar o histórico.</div>
        </details>
        <button class="danger inventory-inactivate" data-inactivate-item="${Number(item.id)}" type="button">Inativar item</button>
      </article>
    `).join('');
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const body = Object.fromEntries(data.entries());
    body.quantidade = Number(body.quantidade);
    body.quantidade_minima = Number(body.quantidade_minima);
    try {
      await request(`${apiBaseUrl}/estoque`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      form.reset();
      form.elements.quantidade.value = '0';
      form.elements.quantidade_minima.value = '0';
      showMessage('Item cadastrado.', 'success');
      await loadItems();
    } catch (error) {
      showMessage(error.message, 'error');
    }
  });

  host.addEventListener('submit', async (event) => {
    const editForm = event.target.closest('[data-edit-item]');
    const movementForm = event.target.closest('[data-move-item]');
    if (!editForm && !movementForm) return;
    event.preventDefault();
    try {
      if (editForm) {
        const body = Object.fromEntries(new FormData(editForm).entries());
        body.quantidade_minima = Number(body.quantidade_minima);
        await request(`${apiBaseUrl}/estoque/${Number(editForm.dataset.editItem)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        showMessage('Dados do item atualizados.', 'success');
      } else {
        const data = new FormData(movementForm);
        const type = data.get('tipo');
        const rawQuantity = Number(data.get('quantidade'));
        const body = type === 'ajuste'
          ? { tipo: type, saldo_novo: rawQuantity }
          : { tipo: type, quantidade: rawQuantity };
        await request(`${apiBaseUrl}/estoque/${Number(movementForm.dataset.moveItem)}/movimentacoes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': window.createRequestId() },
          body: JSON.stringify(body)
        });
        movementForm.reset();
        showMessage('Movimentação registrada.', 'success');
      }
      await loadItems();
    } catch (error) {
      showMessage(error.message, 'error');
    }
  });

  host.addEventListener('change', async (event) => {
    const details = event.target.closest('[data-history-item]');
    if (!details || !details.open) return;
    await loadMovementHistory(details);
  });

  async function loadMovementHistory(details) {
    const list = details.querySelector('.inventory-history-list');
    try {
      const records = await request(`${apiBaseUrl}/estoque/${Number(details.dataset.historyItem)}/movimentacoes`);
      list.innerHTML = records.length ? records.map((movement) => `
        <div class="inventory-history-row">
          <strong>${escapeHtml(movement.tipo)} · ${escapeHtml(movement.quantidade)}</strong>
          <span>${escapeHtml(new Date(movement.criado_em).toLocaleString('pt-BR'))} · ${escapeHtml(movement.usuario)}</span>
          <span>${escapeHtml(movement.saldo_anterior)} → ${escapeHtml(movement.saldo_novo)}</span>
        </div>
      `).join('') : '<div class="muted">Sem movimentações registradas.</div>';
    } catch (error) {
      list.textContent = error.message;
    }
  }

  host.addEventListener('click', (event) => {
    const summary = event.target.closest('[data-history-item] summary');
    if (!summary) return;
    window.setTimeout(() => {
      const details = summary.parentElement;
      if (details.open) loadMovementHistory(details);
    }, 0);
  });

  host.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-inactivate-item]');
    if (!button || !window.confirm('Inativar este item? O histórico de movimentações será preservado.')) return;
    try {
      await request(`${apiBaseUrl}/estoque/${Number(button.dataset.inactivateItem)}/inativar`, { method: 'POST' });
      showMessage('Item inativado.', 'success');
      await loadItems();
    } catch (error) {
      showMessage(error.message, 'error');
    }
  });

  document.getElementById('inventoryRefresh').addEventListener('click', loadItems);
  document.getElementById('inventorySearch').addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(loadItems, 200);
  });
  loadItems();
})();
