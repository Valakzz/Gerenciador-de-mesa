// Utilitários compartilhados pelas telas. Carregue antes dos demais scripts.
(function () {
  const currencyFormatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const timeFormatter = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  /** Formata um valor em reais (ex.: 1234.5 -> "R$ 1.234,50"). */
  function formatMoney(value) {
    const amount = Number(value);
    return currencyFormatter.format(Number.isFinite(amount) ? amount : 0);
  }

  /** Hora no formato HH:MM; `fallback` quando o valor não é uma data válida. */
  function formatTime(value, fallback = 'Sem horário') {
    if (!value) return fallback;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? fallback : timeFormatter.format(date);
  }

  window.AppUtils = Object.freeze({
    API_BASE_URL: `${window.location.origin}/api`,
    escapeHtml,
    formatMoney,
    formatTime
  });
})();
