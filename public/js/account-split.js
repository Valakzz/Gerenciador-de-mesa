(function () {
  const refreshers = new Map();
  // Se o usuário abriu a divisão, ela continua aberta quando o painel é redesenhado.
  const openSplits = new Set();

  function calculateAccountShares(totalCents, people) {
    if (!Number.isSafeInteger(totalCents) || totalCents < 0
      || !Number.isInteger(people) || people < 1 || people > 6) {
      throw new RangeError('Informe um total válido e de 1 a 6 pessoas.');
    }
    const baseCents = Math.floor(totalCents / people);
    const extraCentPeople = totalCents % people;
    return Array.from({ length: people }, (_, index) =>
      baseCents + (index < extraCentPeople ? 1 : 0));
  }

  function calculateSelectedSubtotalCents(items, selectedQuantities) {
    return items.reduce((total, item) => {
      const id = String(item.id);
      const quantity = Number(selectedQuantities[id] ?? 0);
      if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > item.quantity
        || !Number.isSafeInteger(item.unitPriceCents) || item.unitPriceCents < 0) {
        throw new RangeError('A seleção de itens contém quantidades inválidas.');
      }
      const lineCents = item.unitPriceCents * quantity;
      if (!Number.isSafeInteger(lineCents) || !Number.isSafeInteger(total + lineCents)) {
        throw new RangeError('O total selecionado excede o limite permitido.');
      }
      return total + lineCents;
    }, 0);
  }

  function formatMoney(value) {
    return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function renderAccountSplitCalculator(total, elementId) {
    const totalCents = Math.round(Number(total) * 100);
    const host = document.getElementById(elementId);
    if (!host || !Number.isSafeInteger(totalCents) || totalCents < 0) return;

    const open = openSplits.has(elementId);
    host.innerHTML = `
      <section class="account-split${open ? ' is-open' : ''}" aria-label="Dividir conta">
        <label class="ui-switch">
          <input type="checkbox" role="switch" data-split-toggle ${open ? 'checked' : ''}>
          <span class="ui-switch-track" aria-hidden="true"></span>
          <span>Dividir valor por pessoa</span>
        </label>
        <div class="account-split-body" ${open ? '' : 'hidden'}>
        <div class="account-split-total">Total da conta: <strong data-split-total>${formatMoney(totalCents / 100)}</strong></div>
        <fieldset>
          <legend>Quantidade de pessoas</legend>
          <div class="account-split-options">
            ${[1, 2, 3, 4, 5, 6].map((people) => `
              <label><input type="radio" name="split-people-${elementId}" value="${people}" ${people === 1 ? 'checked' : ''}> ${people}</label>
            `).join('')}
          </div>
        </fieldset>
        <div class="account-split-result" aria-live="polite"></div>
        </div>
      </section>
    `;

    const result = host.querySelector('.account-split-result');
    const toggle = host.querySelector('[data-split-toggle]');
    toggle.addEventListener('change', () => {
      if (toggle.checked) openSplits.add(elementId);
      else openSplits.delete(elementId);
      host.querySelector('.account-split').classList.toggle('is-open', toggle.checked);
      host.querySelector('.account-split-body').hidden = !toggle.checked;
    });
    const radios = [...host.querySelectorAll('input[type="radio"]')];
    const update = (people) => {
      const currentTotal = Math.round(Number(host.dataset.total || totalCents / 100) * 100);
      if (!Number.isSafeInteger(currentTotal) || currentTotal < 0) return;
      const shares = calculateAccountShares(currentTotal, people);
      host.querySelector('[data-split-total]').textContent = formatMoney(currentTotal / 100);
      result.innerHTML = `
        <strong>${people} ${people === 1 ? 'pessoa' : 'pessoas'} · ${formatMoney(currentTotal / 100)} no total</strong>
        <ul>${shares.map((cents, index) =>
          `<li>Pessoa ${index + 1}: ${formatMoney(cents / 100)}</li>`
        ).join('')}</ul>
      `;
    };

    host.dataset.total = String(Number(total));
    radios.forEach((radio) => {
      radio.addEventListener('change', () => update(Number(radio.value)));
    });
    refreshers.set(elementId, (nextTotal) => {
      host.dataset.total = String(nextTotal);
      const selected = radios.find((radio) => radio.checked);
      update(Number(selected?.value || 1));
    });
    update(1);
  }

  const api = typeof window === 'undefined' ? globalThis : window;
  api.renderAccountSplitCalculator = renderAccountSplitCalculator;
  api.updateAccountSplitCalculator = (elementId, total) => refreshers.get(elementId)?.(total);
  api.calculateSelectedSubtotalCents = calculateSelectedSubtotalCents;
  api.calculateAccountShares = calculateAccountShares;
})();
