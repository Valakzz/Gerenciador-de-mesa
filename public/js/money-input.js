(function () {
  function parseBrazilianMoneyCents(value) {
    if (value === '' || value === null || value === undefined) return null;
    let normalized = String(value).trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
    if (!normalized) return null;
    if (normalized === '.' || normalized === ',') return null;
    if (normalized.includes(',') && normalized.includes('.')) {
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else if (normalized.includes(',')) {
      normalized = normalized.replace(',', '.');
    } else if ((normalized.match(/\./g) || []).length > 1) {
      const groups = normalized.split('.');
      const last = groups[groups.length - 1];
      const wholeGroups = groups.slice(0, -1);
      if (!/^\d{1,3}$/.test(wholeGroups[0])
        || wholeGroups.slice(1).some((group) => !/^\d{3}$/.test(group))) return null;
      if (wholeGroups.length > 1 && /^\d{3}$/.test(last)) {
        normalized = groups.join('');
      } else if (/^\d{1,2}$/.test(last)) {
        normalized = `${wholeGroups.join('')}.${last}`;
      } else {
        return null;
      }
    }
    if (normalized.startsWith('.')) normalized = `0${normalized}`;
    if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) return null;
    const amount = Number(normalized);
    return Number.isSafeInteger(Math.round(amount * 100)) ? Math.round(amount * 100) : null;
  }

  function formatBrazilianMoneyInput(input) {
    const cents = parseBrazilianMoneyCents(input.value);
    if (cents === null) return;
    input.value = (cents / 100).toFixed(2).replace('.', ',');
  }

  window.parseBrazilianMoneyCents = parseBrazilianMoneyCents;
  window.formatBrazilianMoneyInput = formatBrazilianMoneyInput;
})();
