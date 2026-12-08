// Cupom (não fiscal) da conta, usado pelo gerenciador de mesas e pelo caixa.
// Uso: abra a janela no próprio clique (`openWindow`, para o navegador não bloquear)
// e depois preencha com `write(janela, dados)`.
(function () {
  const { escapeHtml, formatMoney } = window.AppUtils;

  function openWindow() {
    return window.open('', '_blank', 'width=400,height=600,menubar=no,toolbar=no,location=no,status=no');
  }

  /**
   * @param {Window} janela
   * @param {{ mesaNumero: string|number, itens: {nome: string, quantidade: number, subtotal: number}[],
   *           desconto?: number, taxaServico?: number, jaPago?: number,
   *           pagamentos?: {rotulo: string, valor: number, troco?: number}[],
   *           atendente?: string }} dados
   * `taxaServico`: valor dos 10% (omitido = não mostra a linha).
   * `jaPago`: quanto a mesa já pagou antes, em pagamentos parciais.
   */
  function write(janela, dados) {
    const agora = new Date();
    const data = agora.toLocaleDateString('pt-BR');
    const hora = agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const comanda = Math.floor(Math.random() * 1000).toString().padStart(4, '0');
    const subtotal = dados.itens.reduce((sum, item) => sum + Number(item.subtotal), 0);
    const desconto = Number(dados.desconto) || 0;
    const taxaServico = Number(dados.taxaServico) || 0;
    const total = Math.max(0, subtotal - desconto) + taxaServico;
    const jaPago = Number(dados.jaPago) || 0;
    const itensHtml = dados.itens.map((item) => {
      const nome = item.nome.length > 28 ? `${item.nome.substring(0, 25)}...` : item.nome;
      return `
        <div class="item-linha">
          <span class="item-nome">${escapeHtml(nome)}</span>
          <span class="item-qtd">${Number(item.quantidade)}x</span>
          <span class="item-preco">${Number(item.subtotal).toFixed(2).replace('.', ',')}</span>
        </div>`;
    }).join('');
    const pagamentos = (dados.pagamentos || []).filter((pagamento) => Number(pagamento.valor) > 0);
    const troco = pagamentos.reduce((sum, pagamento) => sum + (Number(pagamento.troco) || 0), 0);
    const pagamentosHtml = pagamentos.length ? `
      <div class="pagamento">
        <div class="linha-pag cabecalho-pagamento"><span>Forma de Pagamento</span><span>Valor</span></div>
        ${pagamentos.map((pagamento) => `
          <div class="linha-pag"><span>${escapeHtml(pagamento.rotulo)}</span><span>${formatMoney(pagamento.valor)}</span></div>
        `).join('')}
        ${troco > 0 ? `<div class="linha-pag troco"><span>Troco</span><span>${formatMoney(troco)}</span></div>` : ''}
      </div>` : '';

    janela.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>CONTA - Mesa ${escapeHtml(dados.mesaNumero)}</title>
        <link rel="stylesheet" href="${window.location.origin}/css/components/receipt.css">
      </head>
      <body>
        <div class="nota" id="notaFiscal">
          <div class="receipt-header">
            <div class="nome-restaurante">🏖️ RESTAURANTE PRAIA</div>
            <div class="endereco">Av. Beira Mar, 123 - Centro</div>
            <div class="telefone">Tel: (11) 99999-9999</div>
            <div class="cnpj">CNPJ: 00.000.000/0001-00</div>
            <div class="divisoria"></div>
            <div class="nao-fiscal">CUPOM NÃO FISCAL</div>
          </div>
          <div class="info-nota">
            <span><span class="label">Mesa:</span> ${escapeHtml(dados.mesaNumero)}</span>
            <span><span class="label">Comanda:</span> ${comanda}</span>
          </div>
          <div class="info-nota">
            <span><span class="label">Data:</span> ${data}</span>
            <span><span class="label">Hora:</span> ${hora}</span>
          </div>
          <div class="info-nota">
            <span><span class="label">Atendente:</span> ${escapeHtml(dados.atendente || 'Admin')}</span>
            <span><span class="label">N°:</span> ${agora.getTime().toString().slice(-6)}</span>
          </div>
          <div class="itens-header"><span>ITEM</span><span>QTD</span><span>R$</span></div>
          ${itensHtml}
          <div class="totais">
            <div class="linha-total"><span class="label">Subtotal</span><span class="valor">${formatMoney(subtotal)}</span></div>
            ${desconto > 0 ? `<div class="linha-total"><span class="label">Desconto</span><span class="valor">-${formatMoney(desconto)}</span></div>` : ''}
            ${dados.taxaServico !== undefined ? `<div class="linha-total"><span class="label">Serviço (10%)</span><span class="valor">${taxaServico > 0 ? formatMoney(taxaServico) : 'não cobrado'}</span></div>` : ''}
            <div class="linha-total total-geral"><span class="label">TOTAL</span><span class="valor">${formatMoney(total)}</span></div>
            ${jaPago > 0 ? `<div class="linha-total"><span class="label">Já pago antes</span><span class="valor">${formatMoney(jaPago)}</span></div>` : ''}
          </div>
          ${pagamentosHtml}
          <div class="codigo-barras">
            ||||||||||||||||||||||||||||||||||||||||
            <span class="numero">${agora.getTime().toString().slice(-8)}</span>
          </div>
          <div class="footer">
            <div class="agradecimento">🙏 OBRIGADO!</div>
            <div>Volte sempre!</div>
            <div class="obs">* Produtos sujeitos a disponibilidade</div>
            <div class="obs">** Cupom não fiscal</div>
            <div class="receipt-timestamp">${data} ${hora} - #${comanda}</div>
          </div>
          <div class="corte">
            - - - - - - - - - - - - - - - - - - - - - - - -
            <br>CORTE AQUI
          </div>
        </div>
        <div class="no-print">
          <button class="receipt-button receipt-button-print" type="button">🖨️ IMPRIMIR</button>
          <br>
          <button class="receipt-button receipt-button-close" type="button">Fechar</button>
        </div>
      </body>
      </html>
    `);
    finish(janela);
  }

  // A janela herda a CSP desta página (sem scripts inline): os botões e a
  // impressão automática são ligados a partir daqui.
  function finish(janela) {
    janela.document.close();
    janela.document.querySelector('.receipt-button-print')?.addEventListener('click', () => janela.print());
    janela.document.querySelector('.receipt-button-close')?.addEventListener('click', () => janela.close());
    const imprimirAposCarregar = () => setTimeout(() => janela.print(), 800);
    if (janela.document.readyState === 'complete') imprimirAposCarregar();
    else janela.addEventListener('load', imprimirAposCarregar, { once: true });
  }

  const linha = (rotulo, valor, classe = '') =>
    `<div class="linha-total ${classe}"><span class="label">${escapeHtml(rotulo)}</span><span class="valor">${escapeHtml(valor)}</span></div>`;

  /**
   * Relatório de caixa no formato de cupom (impressora térmica).
   * @param {Window} janela
   * @param {{ titulo: string, periodo: string,
   *           secoes: { titulo?: string, linhas: { rotulo: string, valor: string, destaque?: boolean }[] }[] }} dados
   */
  function writeReport(janela, dados) {
    const agora = new Date();
    const emitido = `${agora.toLocaleDateString('pt-BR')} ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    const secoesHtml = dados.secoes.map((secao) => `
      <div class="totais">
        ${secao.titulo ? `<div class="itens-header"><span>${escapeHtml(secao.titulo)}</span></div>` : ''}
        ${secao.linhas.length
          ? secao.linhas.map((item) => linha(item.rotulo, item.valor, item.destaque ? 'total-geral' : '')).join('')
          : linha('Nenhum registro', '')}
      </div>`).join('');

    janela.document.open(); // descarta o "Gerando relatório..." provisório
    janela.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${escapeHtml(dados.titulo)}</title>
        <link rel="stylesheet" href="${window.location.origin}/css/components/receipt.css">
      </head>
      <body>
        <div class="nota">
          <div class="receipt-header">
            <div class="nome-restaurante">🏖️ RESTAURANTE PRAIA</div>
            <div class="divisoria"></div>
            <div class="nao-fiscal">${escapeHtml(dados.titulo.toUpperCase())}</div>
          </div>
          <div class="info-nota"><span><span class="label">Período:</span> ${escapeHtml(dados.periodo)}</span></div>
          <div class="info-nota"><span><span class="label">Emitido:</span> ${escapeHtml(emitido)}</span></div>
          ${secoesHtml}
          <div class="footer"><div class="obs">Relatório interno — não é documento fiscal</div></div>
          <div class="corte">
            - - - - - - - - - - - - - - - - - - - - - - - -
            <br>CORTE AQUI
          </div>
        </div>
        <div class="no-print">
          <button class="receipt-button receipt-button-print" type="button">🖨️ IMPRIMIR</button>
          <br>
          <button class="receipt-button receipt-button-close" type="button">Fechar</button>
        </div>
      </body>
      </html>
    `);
    finish(janela);
  }

  window.ReceiptPrinter = Object.freeze({ openWindow, write, writeReport });
})();
