(function () {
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

  function formatMoney(value) {
    return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function renderAccountSplitCalculator(total, elementId) {
    const totalCents = Math.round(Number(total) * 100);
    const host = document.getElementById(elementId);
    if (!host || !Number.isSafeInteger(totalCents) || totalCents < 0) return;

    host.innerHTML = `
      <section class="account-split" aria-label="Dividir conta">
        <h3>Dividir valor por pessoa</h3>
        <div class="account-split-total">Total da conta: <strong>${formatMoney(totalCents / 100)}</strong></div>
        <fieldset>
          <legend>Quantidade de pessoas</legend>
          <div class="account-split-options">
            ${[1, 2, 3, 4, 5, 6].map((people) => `
              <label><input type="radio" name="split-people-${elementId}" value="${people}" ${people === 1 ? 'checked' : ''}> ${people}</label>
            `).join('')}
          </div>
        </fieldset>
        <div class="account-split-result" aria-live="polite"></div>
      </section>
    `;

    const result = host.querySelector('.account-split-result');
    const update = (people) => {
      const shares = calculateAccountShares(totalCents, people);
      result.innerHTML = `
        <strong>${people} ${people === 1 ? 'pessoa' : 'pessoas'} · ${formatMoney(totalCents / 100)} no total</strong>
        <ul>${shares.map((cents, index) =>
          `<li>Pessoa ${index + 1}: ${formatMoney(cents / 100)}</li>`
        ).join('')}</ul>
      `;
    };

    host.querySelectorAll('input[type="radio"]').forEach((radio) => {
      radio.addEventListener('change', () => update(Number(radio.value)));
    });
    update(1);
  }

  const api = typeof window === 'undefined' ? globalThis : window;
  api.renderAccountSplitCalculator = renderAccountSplitCalculator;
  api.calculateAccountShares = calculateAccountShares;
})();
