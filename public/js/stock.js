// Tela de estoque: produtos do cardápio (preço, categoria, preparo e saldo) e insumos.
(function () {
  const apiBaseUrl = window.AppUtils.API_BASE_URL;
  const { escapeHtml, formatMoney, showToast } = window.AppUtils;
  const host = document.getElementById('inventoryItems');
  const form = document.getElementById('inventoryCreateForm');
  let items = [];
  let categories = [];
  let activeFilter = 'todos';
  let searchTimer = null;

  function showMessage(text, type = '') {
    const message = document.getElementById('inventoryMessage');
    message.hidden = true;
    if (!text) return;
    if (type === 'error') {
      message.textContent = text;
      message.className = 'notice error';
      message.hidden = false;
    } else {
      showToast(text);
    }
  }

  async function request(url, options = {}) {
    const response = await window.apiFetch(url, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Falha na operação (${response.status})`);
    return body;
  }

  function formatQuantity(value) {
    const number = Number(value);
    return Number.isFinite(number)
      ? number.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
      : String(value ?? '');
  }

  function priceInputValue(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number.toFixed(2).replace('.', ',') : '';
  }

  /** Converte "12,50" em 12.5; lança erro com mensagem amigável quando inválido. */
  function readPrice(raw) {
    const cents = window.parseBrazilianMoneyCents(String(raw || ''));
    if (cents === null || cents <= 0) throw new Error('Informe um preço válido maior que zero.');
    return cents / 100;
  }

  /**
   * Reduz a foto no navegador (máx. 1000 px, JPEG) antes de enviar: o upload fica
   * leve mesmo com fotos do celular.
   */
  async function resizeImage(file) {
    if (!file || !file.type.startsWith('image/')) throw new Error('Escolha uma imagem JPG, PNG ou WEBP.');
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return new Promise((resolve, reject) => canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Não foi possível processar a imagem.'))),
      'image/jpeg', 0.85
    ));
  }

  async function uploadPhoto(itemId, file) {
    const blob = await resizeImage(file);
    return request(`${apiBaseUrl}/estoque/${Number(itemId)}/foto`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob
    });
  }

  function categoryOptions(selectedId) {
    return categories.map((category) => `
      <option value="${Number(category.id)}" ${Number(category.id) === Number(selectedId) ? 'selected' : ''}>
        ${escapeHtml(category.icone || '📌')} ${escapeHtml(category.nome)}
      </option>`).join('');
  }

  function categoryHasPreparation(categoryId) {
    const category = categories.find((entry) => Number(entry.id) === Number(categoryId));
    return category ? !category.entrega_direta : true;
  }

  // ===== Formulário de cadastro =====
  function syncCreateForm() {
    const isProduct = form.elements.no_cardapio.checked;
    form.querySelector('[data-product-fields]').hidden = !isProduct;
    form.querySelector('[data-supply-fields]').hidden = isProduct;
    form.elements.categoria_id.required = isProduct;
    form.elements.preco.required = isProduct;
  }

  function renderCategorySelect(selectedId) {
    const select = form.elements.categoria_id;
    const current = selectedId ?? select.value;
    select.innerHTML = categories.length
      ? categoryOptions(current)
      : '<option value="">Crie uma categoria primeiro</option>';
    if (!current && categories[0]) select.value = String(categories[0].id);
    form.elements.tem_preparo.checked = categoryHasPreparation(select.value);
  }

  async function loadCategories(selectedId) {
    categories = await request(`${apiBaseUrl}/categorias`);
    renderCategorySelect(selectedId);
  }

  form.elements.no_cardapio.addEventListener('change', syncCreateForm);
  form.elements.categoria_id.addEventListener('change', () => {
    form.elements.tem_preparo.checked = categoryHasPreparation(form.elements.categoria_id.value);
  });
  form.elements.preco.addEventListener('blur', () => window.formatBrazilianMoneyInput(form.elements.preco));

  document.getElementById('newCategoryCreate').addEventListener('click', async () => {
    const name = document.getElementById('newCategoryName');
    try {
      const created = await request(`${apiBaseUrl}/categorias`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: name.value,
          icone: document.getElementById('newCategoryIcon').value || null,
          tem_preparo: document.getElementById('newCategoryPreparation').checked
        })
      });
      name.value = '';
      document.getElementById('newCategoryIcon').value = '';
      document.querySelector('.inventory-new-category').open = false;
      await loadCategories(created.id);
      renderFilters();
      showMessage(`Categoria "${created.nome}" criada.`, 'success');
    } catch (error) {
      showMessage(error.message, 'error');
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const isProduct = form.elements.no_cardapio.checked;
    try {
      const body = {
        nome: data.get('nome'),
        quantidade: Number(data.get('quantidade')),
        quantidade_minima: Number(data.get('quantidade_minima')),
        unidade_medida: data.get('unidade_medida'),
        descricao: data.get('descricao'),
        no_cardapio: isProduct
      };
      if (isProduct) {
        body.categoria_id = Number(data.get('categoria_id'));
        body.preco = readPrice(data.get('preco'));
        body.tem_preparo = form.elements.tem_preparo.checked;
        body.controla_estoque = form.elements.controla_estoque.checked;
      } else {
        body.categoria = data.get('categoria');
      }
      const photo = isProduct ? form.elements.foto.files[0] : null;
      const created = await request(`${apiBaseUrl}/estoque`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (photo) {
        try {
          await uploadPhoto(created.id, photo);
        } catch (error) {
          showMessage(`Produto cadastrado, mas a foto não foi enviada: ${error.message}`, 'error');
        }
      }
      const categoryId = form.elements.categoria_id.value;
      form.reset();
      form.elements.quantidade.value = '0';
      form.elements.quantidade_minima.value = '0';
      form.elements.unidade_medida.value = 'unidade';
      renderCategorySelect(categoryId);
      syncCreateForm();
      showMessage(isProduct ? `"${created.nome}" cadastrado e já disponível no cardápio.` : 'Insumo cadastrado.', 'success');
      await loadItems();
    } catch (error) {
      showMessage(error.message, 'error');
    }
  });

  // ===== Lista =====
  async function loadItems() {
    try {
      const query = document.getElementById('inventorySearch').value.trim();
      items = await request(`${apiBaseUrl}/estoque${query ? `?q=${encodeURIComponent(query)}` : ''}`);
      renderFilters();
      renderItems();
    } catch (error) {
      host.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
      showMessage(error.message, 'error');
    }
  }

  function filteredItems() {
    if (activeFilter === 'todos') return items;
    if (activeFilter === 'insumos') return items.filter((item) => !item.no_cardapio);
    if (activeFilter === 'baixo') return items.filter((item) => item.estoque_baixo);
    return items.filter((item) => item.no_cardapio && Number(item.categoria_id) === Number(activeFilter));
  }

  function renderFilters() {
    const counts = new Map();
    items.forEach((item) => {
      const key = item.no_cardapio ? String(item.categoria_id) : 'insumos';
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const low = items.filter((item) => item.estoque_baixo).length;
    const chips = [
      ['todos', '📋 Todos', items.length],
      ...categories.map((category) => [String(category.id), `${category.icone || '📌'} ${category.nome}`, counts.get(String(category.id)) || 0]),
      ['insumos', '🧺 Insumos', counts.get('insumos') || 0],
      ['baixo', '⚠️ Estoque baixo', low]
    ].filter(([key, , count]) => key === 'todos' || count > 0);
    if (!chips.some(([key]) => key === activeFilter)) activeFilter = 'todos';
    document.getElementById('inventoryFilters').innerHTML = chips.map(([key, label, count]) => `
      <button type="button" class="inventory-filter ${key === activeFilter ? 'active' : ''}" data-filter="${escapeHtml(key)}">
        ${escapeHtml(label)} <span>${count}</span>
      </button>`).join('');
  }

  function renderSummary() {
    const summary = document.getElementById('inventorySummary');
    const products = items.filter((item) => item.no_cardapio).length;
    const low = items.filter((item) => item.estoque_baixo).length;
    summary.textContent = items.length
      ? `${products} no cardápio · ${items.length - products} insumos · ${low} com estoque baixo`
      : '';
  }

  function productBadges(item) {
    if (!item.no_cardapio) return '<span class="inventory-chip">Insumo</span>';
    const unavailable = item.controla_estoque && Number(item.quantidade) < 1;
    return `
      <span class="inventory-price">${formatMoney(item.preco)}</span>
      ${item.tem_preparo
        ? '<span class="inventory-chip kitchen">👨‍🍳 Vai para a cozinha</span>'
        : '<span class="inventory-chip direct">⚡ Sem preparo</span>'}
      ${unavailable ? '<span class="inventory-chip unavailable">⛔ Indisponível</span>'
        : item.controla_estoque ? '' : '<span class="inventory-chip">∞ Sem controle de estoque</span>'}`;
  }

  function editForm(item) {
    const id = Number(item.id);
    const productFields = item.no_cardapio ? `
      <label>Preço (R$)<input name="preco" inputmode="decimal" value="${escapeHtml(priceInputValue(item.preco))}" data-money required></label>
      <label>Categoria<select name="categoria_id" required>${categoryOptions(item.categoria_id)}</select></label>
      <label class="inventory-check inventory-span">
        <input name="tem_preparo" type="checkbox" ${item.tem_preparo ? 'checked' : ''}>
        Tem preparo — vai para a cozinha
      </label>
      <label class="inventory-check inventory-span">
        <input name="controla_estoque" type="checkbox" ${item.controla_estoque ? 'checked' : ''}>
        <span>Controlar estoque<small class="inventory-hint">Pedidos descontam a quantidade; sem estoque, fica indisponível</small></span>
      </label>
      <div class="inventory-photo-edit inventory-span">
        ${item.foto_url ? `<img src="${escapeHtml(item.foto_url)}" alt="Foto de ${escapeHtml(item.nome)}">` : '<div class="inventory-photo-empty">Sem foto</div>'}
        <div>
          <label class="secondary inventory-photo-button">📷 ${item.foto_url ? 'Trocar foto' : 'Adicionar foto'}
            <input type="file" accept="image/jpeg,image/png,image/webp" data-photo-item="${Number(item.id)}" hidden>
          </label>
          ${item.foto_url ? `<button class="danger inventory-photo-remove" type="button" data-remove-photo="${Number(item.id)}">Remover foto</button>` : ''}
        </div>
      </div>` : `
      <label>Categoria<input name="categoria" value="${escapeHtml(item.categoria || '')}" maxlength="80"></label>`;
    return `
      <form class="inventory-edit-form" data-edit-item="${id}" data-product="${item.no_cardapio ? 'true' : 'false'}">
        <label class="inventory-span">Nome<input name="nome" value="${escapeHtml(item.nome)}" maxlength="120" required></label>
        ${productFields}
        <label>Unidade<input name="unidade_medida" value="${escapeHtml(item.unidade_medida)}" maxlength="40" required></label>
        <label>Quantidade mínima<input name="quantidade_minima" type="number" min="0" step="0.001" value="${Number(item.quantidade_minima) || 0}" required></label>
        <label class="inventory-span">Descrição<textarea name="descricao" maxlength="500" rows="2">${escapeHtml(item.descricao || '')}</textarea></label>
        <div class="inventory-edit-actions inventory-span">
          <button class="danger inventory-inactivate" data-inactivate-item="${id}" data-product="${item.no_cardapio ? 'true' : 'false'}" type="button">${item.no_cardapio ? 'Remover do cardápio' : 'Inativar insumo'}</button>
          <button class="primary" type="submit">Salvar alterações</button>
        </div>
      </form>`;
  }

  function renderItems() {
    renderSummary();
    const visible = filteredItems();
    if (!visible.length) {
      host.innerHTML = '<div class="empty">Nenhum item encontrado.</div>';
      return;
    }
    host.innerHTML = visible.map((item) => {
      const id = Number(item.id);
      const minimum = Number(item.quantidade_minima) || 0;
      const fill = minimum > 0
        ? Math.max(0, Math.min(100, (Number(item.quantidade) / (minimum * 2)) * 100))
        : 100;
      return `
      <article class="inventory-item ${item.estoque_baixo ? 'low-stock' : ''} ${item.no_cardapio ? '' : 'supply'}">
        <div class="inventory-item-heading">
          ${item.foto_url ? `<img class="inventory-thumb" src="${escapeHtml(item.foto_url)}" alt="" loading="lazy">` : ''}
          <div class="inventory-item-title">
            <h3>${escapeHtml(item.nome)}</h3>
            <span class="inventory-category">${escapeHtml(item.no_cardapio ? `${item.categoria_icone || '📌'} ${item.categoria || 'Sem categoria'}` : (item.categoria || 'Sem categoria'))}</span>
          </div>
          ${item.estoque_baixo ? '<strong class="inventory-badge low">Estoque baixo</strong>' : ''}
        </div>
        <div class="inventory-product-line">${productBadges(item)}</div>
        <div class="inventory-balance">
          <strong>${escapeHtml(formatQuantity(item.quantidade))}</strong>
          <span>${escapeHtml(item.unidade_medida)}</span>
          <span class="muted">${minimum > 0 ? `Mínimo: ${escapeHtml(formatQuantity(minimum))}` : 'Sem mínimo definido'}</span>
        </div>
        ${minimum > 0 ? `<div class="inventory-meter" aria-hidden="true"><span style="width: ${fill.toFixed(0)}%"></span></div>` : ''}
        <form class="inventory-movement-form" data-move-item="${id}">
          <label>Quantidade em estoque<select name="tipo"><option value="entrada">Entrada (+)</option><option value="saida">Saída (−)</option><option value="ajuste">Corrigir saldo para</option></select></label>
          <label>Quantidade<input name="quantidade" type="number" min="0" step="0.001" required></label>
          <button class="primary" type="submit">Registrar</button>
        </form>
        <div class="inventory-extras">
          <details class="inventory-details">
            <summary>✏️ Editar ${item.no_cardapio ? 'produto (nome, preço, categoria, preparo)' : 'insumo'}</summary>
            ${editForm(item)}
          </details>
          <details class="inventory-details inventory-history" data-history-item="${id}">
            <summary>Movimentações</summary><div class="inventory-history-list">Abra para carregar o histórico.</div>
          </details>
        </div>
      </article>
    `;
    }).join('');
  }

  document.getElementById('inventoryFilters').addEventListener('click', (event) => {
    const button = event.target.closest('[data-filter]');
    if (!button) return;
    activeFilter = button.dataset.filter;
    renderFilters();
    renderItems();
  });

  host.addEventListener('focusout', (event) => {
    if (event.target.matches('[data-money]')) window.formatBrazilianMoneyInput(event.target);
  });

  host.addEventListener('submit', async (event) => {
    const edit = event.target.closest('[data-edit-item]');
    const movementForm = event.target.closest('[data-move-item]');
    if (!edit && !movementForm) return;
    event.preventDefault();
    try {
      if (edit) {
        const data = new FormData(edit);
        const body = {
          nome: data.get('nome'),
          unidade_medida: data.get('unidade_medida'),
          quantidade_minima: Number(data.get('quantidade_minima')),
          descricao: data.get('descricao')
        };
        if (edit.dataset.product === 'true') {
          body.preco = readPrice(data.get('preco'));
          body.categoria_id = Number(data.get('categoria_id'));
          body.tem_preparo = edit.elements.tem_preparo.checked;
          body.controla_estoque = edit.elements.controla_estoque.checked;
        } else {
          body.categoria = data.get('categoria');
        }
        await request(`${apiBaseUrl}/estoque/${Number(edit.dataset.editItem)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        showMessage(`"${body.nome}" atualizado.`, 'success');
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
        showMessage('Movimentação registrada.', 'success');
      }
      await loadItems();
    } catch (error) {
      showMessage(error.message, 'error');
    }
  });

  async function loadMovementHistory(details) {
    const list = details.querySelector('.inventory-history-list');
    try {
      const records = await request(`${apiBaseUrl}/estoque/${Number(details.dataset.historyItem)}/movimentacoes`);
      list.innerHTML = records.length ? records.map((movement) => `
        <div class="inventory-history-row">
          <strong>${escapeHtml(movement.tipo)} · ${escapeHtml(formatQuantity(movement.quantidade))}</strong>
          <span>${escapeHtml(new Date(movement.criado_em).toLocaleString('pt-BR'))} · ${escapeHtml(movement.usuario)}</span>
          <span>${escapeHtml(formatQuantity(movement.saldo_anterior))} → ${escapeHtml(formatQuantity(movement.saldo_novo))}</span>
        </div>
      `).join('') : '<div class="muted">Sem movimentações registradas.</div>';
    } catch (error) {
      list.textContent = error.message;
    }
  }

  host.addEventListener('toggle', (event) => {
    const details = event.target.closest?.('[data-history-item]');
    if (details && details.open) loadMovementHistory(details);
  }, true);

  host.addEventListener('change', async (event) => {
    const input = event.target.closest('[data-photo-item]');
    if (!input || !input.files[0]) return;
    try {
      await uploadPhoto(input.dataset.photoItem, input.files[0]);
      showMessage('Foto atualizada.', 'success');
      await loadItems();
    } catch (error) {
      showMessage(error.message, 'error');
    }
  });

  host.addEventListener('click', async (event) => {
    const removePhoto = event.target.closest('[data-remove-photo]');
    if (removePhoto) {
      if (!window.confirm('Remover a foto deste produto?')) return;
      try {
        await request(`${apiBaseUrl}/estoque/${Number(removePhoto.dataset.removePhoto)}/foto`, { method: 'DELETE' });
        showMessage('Foto removida.', 'success');
        await loadItems();
      } catch (error) {
        showMessage(error.message, 'error');
      }
      return;
    }
    const button = event.target.closest('[data-inactivate-item]');
    if (!button) return;
    const isProduct = button.dataset.product === 'true';
    const question = isProduct
      ? 'Remover este produto do cardápio? Ele deixa de aparecer para pedidos e no cardápio online. Pedidos e histórico já registrados são preservados.'
      : 'Inativar este insumo? O histórico de movimentações será preservado.';
    if (!window.confirm(question)) return;
    try {
      await request(`${apiBaseUrl}/estoque/${Number(button.dataset.inactivateItem)}/inativar`, { method: 'POST' });
      showMessage(isProduct ? 'Produto removido do cardápio.' : 'Insumo inativado.', 'success');
      await loadItems();
    } catch (error) {
      showMessage(error.message, 'error');
    }
  });

  document.getElementById('inventoryRefresh').addEventListener('click', async () => {
    await loadCategories();
    await loadItems();
  });
  document.getElementById('inventorySearch').addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(loadItems, 200);
  });

  syncCreateForm();
  loadCategories()
    .catch((error) => showMessage(error.message, 'error'))
    .finally(loadItems);
})();
