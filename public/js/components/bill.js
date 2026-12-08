// Cálculo e exibição da conta: taxa de serviço (10%) opcional e pagamentos parciais.
// Usado pelo caixa e pelo gerenciador de mesas; o backend refaz o mesmo cálculo.
(function () {
  const { escapeHtml, formatMoney } = window.AppUtils;
  const FEE_PERCENT = 10;
  const PAYMENT_LABELS = {
    dinheiro: 'Dinheiro',
    cartao_debito: 'Cartão de débito',
    cartao_credito: 'Cartão de crédito',
    pix: 'Pix'
  };

  function feeCents(baseCents) {
    return Math.round((baseCents * FEE_PERCENT) / 100);
  }

  /** Valores em centavos: a taxa incide sobre o subtotal já com desconto. */
  function compute({ subtotalCents, discountCents = 0, chargeFee }) {
    const baseCents = Math.max(0, subtotalCents - discountCents);
    const fee = chargeFee ? feeCents(baseCents) : 0;
    return { subtotalCents, discountCents, baseCents, feeCents: fee, totalCents: baseCents + fee };
  }

  /** @param {{ label: string, cents: number, kind?: 'muted'|'paid'|'total', prefix?: string, key?: string }[]} lines */
  function linesHtml(lines) {
    return `<div class="bill-lines">${lines.map((line) => `
      <div class="bill-line${line.kind ? ` is-${line.kind}` : ''}"${line.key ? ` data-bill-line="${escapeHtml(line.key)}"` : ''}>
        <span>${escapeHtml(line.label)}</span>
        <strong data-bill-value>${line.prefix || ''}${formatMoney(line.cents / 100)}</strong>
      </div>`).join('')}</div>`;
  }

  function itemsText(items) {
    return (items || []).map((item) => `${Number(item.quantidade)}× ${item.produto}`).join(', ');
  }

  /** Lista dos pagamentos parciais já feitos nesta conta ("pago R$ y dos itens x"). */
  function partialsHtml(partials) {
    if (!partials?.length) return '';
    return `
      <section class="partial-payments" aria-label="Pagamentos parciais">
        <h4>Já pago nesta conta</h4>
        <ul>${partials.map((partial) => {
          const when = new Date(partial.criado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          const forms = (partial.pagamentos || []).map((payment) => PAYMENT_LABELS[payment.forma_pagamento] || payment.forma_pagamento).join(' + ');
          const extras = [
            Number(partial.desconto) > 0 ? `desconto ${formatMoney(partial.desconto)}` : '',
            Number(partial.taxa_servico) > 0 ? `10% ${formatMoney(partial.taxa_servico)}` : 'sem 10%'
          ].filter(Boolean).join(' · ');
          return `<li><strong>${escapeHtml(when)} · ${formatMoney(partial.total)}</strong>${forms ? ` (${escapeHtml(forms)})` : ''}
            <span>${escapeHtml(itemsText(partial.itens))}</span><span>${escapeHtml(extras)}</span></li>`;
        }).join('')}</ul>
      </section>`;
  }

  /** Interruptor "Cliente paga os 10%?". */
  function feeSwitchHtml(id, checked, disabled) {
    return `
      <div class="service-fee">
        <label class="ui-switch">
          <input id="${escapeHtml(id)}" type="checkbox" role="switch" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
          <span class="ui-switch-track" aria-hidden="true"></span>
          <span>Cliente pagou os ${FEE_PERCENT}% de serviço</span>
        </label>
        <small>Desligado: fecha só com o subtotal</small>
      </div>`;
  }

  window.Bill = Object.freeze({ FEE_PERCENT, PAYMENT_LABELS, feeCents, compute, linesHtml, partialsHtml, feeSwitchHtml });
})();
