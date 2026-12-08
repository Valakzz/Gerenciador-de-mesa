// Cardápio público (somente leitura): não exige login e não permite pedidos.
(function () {
  const { API_BASE_URL, escapeHtml, formatMoney } = window.AppUtils;
  const content = document.getElementById('menuContent');
  const nav = document.getElementById('menuCategories');
  const search = document.getElementById('menuSearch');
  let categories = [];
  let observer = null;

  function normalize(text) {
    return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function itemCard(item, icon) {
    const soldOut = item.disponivel === false;
    return `
      <article class="menu-item ${soldOut ? 'sold-out' : ''}">
        <div class="menu-item-media">
          ${item.foto_url
            ? `<img src="${escapeHtml(item.foto_url)}" alt="${escapeHtml(item.nome)}" loading="lazy">`
            : `<span class="menu-item-placeholder" aria-hidden="true">${escapeHtml(icon || '🍽️')}</span>`}
          ${soldOut ? '<span class="menu-tag">Esgotado</span>' : ''}
        </div>
        <div class="menu-item-body">
          <h3>${escapeHtml(item.nome)}</h3>
          ${item.descricao ? `<p>${escapeHtml(item.descricao)}</p>` : ''}
          <strong class="menu-price">${formatMoney(item.preco)}</strong>
        </div>
      </article>`;
  }

  function highlight(id) {
    nav.querySelectorAll('.menu-chip').forEach((chip) => {
      const active = chip.dataset.target === id;
      chip.classList.toggle('active', active);
      if (active) chip.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    });
  }

  function watchSections() {
    observer?.disconnect();
    if (!('IntersectionObserver' in window)) return;
    observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (visible) highlight(visible.target.id);
    }, { rootMargin: '-140px 0px -60% 0px' });
    content.querySelectorAll('.menu-section').forEach((section) => observer.observe(section));
  }

  function render() {
    const term = normalize(search.value.trim());
    const visible = categories
      .map((category) => ({
        ...category,
        itens: term
          ? category.itens.filter((item) => normalize(`${item.nome} ${item.descricao || ''}`).includes(term))
          : category.itens
      }))
      .filter((category) => category.itens.length);

    nav.innerHTML = visible.map((category) => `
      <a class="menu-chip" data-target="categoria-${Number(category.id)}" href="#categoria-${Number(category.id)}">
        <span aria-hidden="true">${escapeHtml(category.icone || '🍽️')}</span> ${escapeHtml(category.nome)}
      </a>
    `).join('');

    content.innerHTML = visible.length ? visible.map((category) => `
      <section class="menu-section" id="categoria-${Number(category.id)}">
        <div class="menu-section-heading">
          <h2><span aria-hidden="true">${escapeHtml(category.icone || '🍽️')}</span> ${escapeHtml(category.nome)}</h2>
          <span>${category.itens.length} ${category.itens.length === 1 ? 'opção' : 'opções'}</span>
        </div>
        <div class="menu-grid">
          ${category.itens.map((item) => itemCard(item, category.icone)).join('')}
        </div>
      </section>
    `).join('') : `<p class="menu-empty">${term ? 'Nenhum produto encontrado para essa busca.' : 'Cardápio indisponível no momento.'}</p>`;
    watchSections();
  }

  async function load() {
    try {
      const response = await fetch(`${API_BASE_URL}/publico/cardapio`, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`Falha ao carregar (${response.status})`);
      categories = (await response.json()).categorias || [];
      render();
    } catch (error) {
      console.error('Erro ao carregar o cardápio:', error);
      if (!categories.length) content.innerHTML = '<p class="menu-empty">Não foi possível carregar o cardápio. Tente novamente em instantes.</p>';
    }
  }

  search.addEventListener('input', render);
  // Mantém preços, fotos e disponibilidade atualizados enquanto a página fica aberta.
  setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
  load();
})();
