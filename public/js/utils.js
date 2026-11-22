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

  /**
   * Notificação discreta no canto inferior direito (some sozinha).
   * `type`: 'success' (padrão) ou 'error'.
   */
  function showToast(text, type = 'success', durationMs = 4000) {
    let host = document.getElementById('appToasts');
    if (!host) {
      host = document.createElement('div');
      host.id = 'appToasts';
      host.className = 'app-toasts';
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    const toast = document.createElement('div');
    toast.className = `app-toast ${type === 'error' ? 'error' : 'success'}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.textContent = text;
    host.appendChild(toast);
    const remove = () => {
      toast.classList.add('leaving');
      setTimeout(() => toast.remove(), 250);
    };
    toast.addEventListener('click', remove);
    setTimeout(remove, type === 'error' ? Math.max(durationMs, 7000) : durationMs);
    return toast;
  }

  window.AppUtils = Object.freeze({
    API_BASE_URL: `${window.location.origin}/api`,
    escapeHtml,
    formatMoney,
    formatTime,
    showToast
  });
})();
