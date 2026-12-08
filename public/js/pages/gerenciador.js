const { API_BASE_URL, escapeHtml: escaparHtml, formatMoney, showToast } = window.AppUtils;

let mesaSelecionada = null;
let cardapioData = [];
let categoriasData = [];
let mesaAtualParaPedido = null;
let filtroAtual = 'todos';
let itensPedidoEmMontagem = [];
let envioPedidoPendente = null;
let rascunhoMesaId = null;
let mesaIdDaSelecaoImpressao = null;
let pedidosDesmarcadosParaImpressao = new Set();
let pausaAtualizacaoSelecaoAte = 0;
let versaoSelecaoImpressao = 0;
// Grupos de produto que o usuário expandiu no painel (começam recolhidos);
// guardado para que a atualização automática não feche o que está aberto.
let gruposExpandidos = new Set();
// Caixa "Transferir itens" aberta no painel (sobrevive à atualização automática).
let transferenciaAberta = false;
let transferindoItens = false;
// Quantas unidades de cada produto agrupado vão para a outra mesa (começa tudo em 0).
let selecaoTransferencia = new Map();

function pausarAtualizacaoAposSelecao() {
    pausaAtualizacaoSelecaoAte = Date.now() + 15000;
    versaoSelecaoImpressao += 1;
}

function chaveRascunhoPedido(mesaId) {
    return `manager-order-draft:${mesaId}`;
}

function chaveEnvioPendente(mesaId) {
    return `manager-order-pending:${mesaId}`;
}

function carregarRascunhoPedido(mesaId) {
    rascunhoMesaId = Number(mesaId);
    itensPedidoEmMontagem = [];
    envioPedidoPendente = null;
    try {
        const savedDraft = sessionStorage.getItem(chaveRascunhoPedido(rascunhoMesaId));
        const savedSubmission = sessionStorage.getItem(chaveEnvioPendente(rascunhoMesaId));
        if (savedDraft) itensPedidoEmMontagem = JSON.parse(savedDraft);
        if (savedSubmission) envioPedidoPendente = JSON.parse(savedSubmission);
        if (!Array.isArray(itensPedidoEmMontagem)) throw new Error('O rascunho do pedido não contém uma lista válida.');
        if (envioPedidoPendente && (!envioPedidoPendente.key || !envioPedidoPendente.body?.itens?.length)) {
            throw new Error('O pedido pendente não contém dados válidos para reenvio.');
        }
    } catch (error) {
        sessionStorage.removeItem(chaveRascunhoPedido(rascunhoMesaId));
        sessionStorage.removeItem(chaveEnvioPendente(rascunhoMesaId));
        itensPedidoEmMontagem = [];
        envioPedidoPendente = null;
        console.error('Não foi possível restaurar o rascunho do pedido:', error);
        alert('O rascunho salvo estava inválido e foi removido. Monte o pedido novamente.');
    }
}

function salvarRascunhoPedido() {
    if (rascunhoMesaId === null) return;
    sessionStorage.setItem(chaveRascunhoPedido(rascunhoMesaId), JSON.stringify(itensPedidoEmMontagem));
}

// ===== INICIALIZAÇÃO =====
let atualizacaoGerenciadorEmAndamento = false;
document.addEventListener('DOMContentLoaded', () => {
    carregarMesas();
});

// Atualiza quando o servidor avisa de mudanças (SSE), com verificação de segurança a cada 30 s
// (o alerta de mesa sem pedidos há 30+ minutos depende do tempo, não de um evento).
window.subscribeToChanges(async () => {
    if (atualizacaoGerenciadorEmAndamento) return;
    if (Date.now() < pausaAtualizacaoSelecaoAte) return;
    atualizacaoGerenciadorEmAndamento = true;
    try {
        await carregarMesas();
    } finally {
        atualizacaoGerenciadorEmAndamento = false;
    }
});

// ===== FUNÇÃO PARA CARREGAR MESAS DO BANCO =====
async function carregarMesas() {
    const desativadasCarregadas = carregarMesasDesativadas();
    const versaoSelecao = versaoSelecaoImpressao;
    const container = document.getElementById('mesas');
    const message = document.getElementById('managerMessage');
    try {
        const selectedMesaId = mesaSelecionada ? Number(mesaSelecionada.dataset.id) : null;
        const isMenuOpen = !document.getElementById('cardapioContainer').hidden;
        const isCheckoutOpen = Boolean(document.querySelector('.manager-checkout'));
        const response = await window.apiFetch(`${API_BASE_URL}/mesas`);
        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(errorData.error || `Falha ao carregar mesas (${response.status})`);
        }
        const mesas = await response.json();
        if (versaoSelecao !== versaoSelecaoImpressao || Date.now() < pausaAtualizacaoSelecaoAte) return;
        message.hidden = true;
        message.textContent = '';
        atualizarResumoMesas(mesas);
        container.innerHTML = '';
        await desativadasCarregadas;
        if (mesas.length === 0 && mesasDesativadas.length === 0) {
            // Banco novo: cria a primeira mesa. Com mesas desativadas/áreas fechadas, não.
            await adicionarMesa();
        } else if (mesas.length === 0) {
            container.innerHTML = '<div class="loading">Todas as mesas estão desativadas. Reabra uma área ou reative uma mesa em "Organizar mapa".</div>';
            renderizarMapaMesas();
        } else {
            renderizarGradeMesas(mesas);
            renderizarMapaMesas();
            if (selectedMesaId !== null) {
                mesaSelecionada = document.querySelector(`#mesas [data-id="${selectedMesaId}"]`);
                if (isMenuOpen) mesaAtualParaPedido = mesaSelecionada;
                marcarMesaSelecionada(mesaSelecionada ? selectedMesaId : null);
                if (mesaSelecionada && !isMenuOpen && !isCheckoutOpen) {
                    await abrirMesa(mesaSelecionada);
                }
            }
        }
    } catch (error) {
        console.error('Erro ao carregar mesas:', error);
        message.textContent = `Não foi possível carregar as mesas: ${error.message}`;
        message.hidden = false;
        if (!container.querySelector('.mesa-card')) {
            container.innerHTML = '<div class="empty">Verifique a conexão e tente atualizar novamente.</div>';
        }
    }
}

// ===== FUNÇÃO PARA ADICIONAR MESA (SALVA NO BANCO) =====
// Usa o menor número livre (ex.: se a Mesa 1 foi apagada, ela é recriada antes da 33).
function proximoNumeroMesa() {
    const usados = new Set([...document.querySelectorAll('#mesas .mesa-card')]
        .map((card) => Number(card.dataset.numero)));
    // Números de mesas desativadas ficam livres: criar a mesa reativa a antiga.
    let numero = 1;
    while (usados.has(numero)) numero += 1;
    return numero;
}

async function adicionarMesa() {
    const numeroMesa = proximoNumeroMesa();
    try {
        const response = await window.apiFetch(`${API_BASE_URL}/mesas`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ numero: numeroMesa })
        });
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || `Não foi possível criar a mesa (${response.status})`);
        }
        await carregarMesas();
    } catch (error) {
        alert('Erro ao criar mesa: ' + error.message);
    }
}

// ===== GRADE DE MESAS (agrupada por área) =====
const AREAS_MESA = { salao: 'Salão', areia: 'Pé na areia' };
const ESTADOS_MESA = ['livre', 'ocupada', 'inativa', 'fechamento_pendente'];

function formatarMinutos(minutos) {
    if (minutos < 60) return `${minutos} min`;
    return `${Math.floor(minutos / 60)}h${String(minutos % 60).padStart(2, '0')}`;
}

function rotuloEstadoMesa(section) {
    const estado = section.dataset.estadoVisual;
    if (estado === 'fechamento_pendente') {
        return section.dataset.impressa === 'true' ? 'Conta impressa' : 'Pagamento parcial';
    }
    return { livre: 'Livre', ocupada: 'Ocupada', inativa: 'Parada 30+ min' }[estado] || 'Livre';
}

/** Redesenha o conteúdo do cartão a partir do que está em section.dataset. */
function desenharCartaoMesa(section) {
    const estado = section.dataset.estadoVisual;
    const itens = Number(section.dataset.itens || 0);
    const total = Number(section.dataset.total || 0);
    const minutos = section.dataset.minutosSemPedido === '' ? null : Number(section.dataset.minutosSemPedido);
    section.classList.remove(...ESTADOS_MESA.map((nome) => `mesa-estado-${nome}`));
    section.classList.add(`mesa-estado-${estado}`);
    section.setAttribute('aria-label', `Mesa ${section.dataset.numero}, ${rotuloEstadoMesa(section)}`);
    const rodape = estado === 'livre'
        ? '<span class="mesa-acao">Abrir mesa →</span>'
        : `<span class="mesa-tempo" title="Tempo desde o último pedido">${minutos !== null ? `há ${formatarMinutos(minutos)}` : ''}</span>
           <span class="mesa-total">${formatMoney(total)}</span>`;
    section.innerHTML = `
        <div class="mesa-header">
            <h2><span class="mesa-rotulo">Mesa</span> <span class="mesa-numero">${escaparHtml(section.dataset.numero)}</span></h2>
            <span class="mesa-status">${rotuloEstadoMesa(section)}</span>
        </div>
        <div class="mesa-meta">
            <span>${itens > 0 ? `${itens} ${itens === 1 ? 'item' : 'itens'}` : 'Sem pedidos'}</span>
        </div>
        <div class="mesa-rodape">${rodape}</div>
    `;
}

function criarMesaHTML(mesa, grid) {
    const novaMesa = document.createElement('section');
    novaMesa.className = 'mesa-card';
    novaMesa.tabIndex = 0;
    novaMesa.setAttribute('role', 'button');
    novaMesa.dataset.id = mesa.id;
    novaMesa.dataset.numero = mesa.numero;
    novaMesa.dataset.area = AREAS_MESA[mesa.area] ? mesa.area : 'salao';
    novaMesa.dataset.formato = mesa.formato || 'quadrada';
    novaMesa.dataset.mapaX = mesa.mapa_x ?? '';
    novaMesa.dataset.mapaY = mesa.mapa_y ?? '';
    novaMesa.dataset.estadoVisual = mesa.estado_visual || (mesa.status === 'ocupada' ? 'ocupada' : 'livre');
    novaMesa.dataset.minutosSemPedido = mesa.minutos_sem_pedido ?? '';
    novaMesa.dataset.ultimoPedido = mesa.ultimo_pedido || '';
    novaMesa.dataset.impressa = String(Boolean(mesa.conta_impressa));
    novaMesa.dataset.fechamentoParcial = String(Boolean(mesa.fechamento_parcial));
    novaMesa.dataset.itens = Number(mesa.itens_abertos || 0);
    novaMesa.dataset.total = Number(mesa.total_aberto || 0);
    novaMesa.dataset.pagoParcial = Number(mesa.total_pago_parcial || 0);
    novaMesa.pedidos = [];
    desenharCartaoMesa(novaMesa);
    novaMesa.addEventListener('click', () => selecionarMesaPeloUsuario(novaMesa));
    novaMesa.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            selecionarMesaPeloUsuario(novaMesa);
        }
    });
    grid.appendChild(novaMesa);
}

function renderizarGradeMesas(mesas) {
    const container = document.getElementById('mesas');
    container.innerHTML = '';
    for (const area of Object.keys(AREAS_MESA)) {
        const daArea = mesas.filter((mesa) => (AREAS_MESA[mesa.area] ? mesa.area : 'salao') === area);
        if (!daArea.length) continue;
        const grupo = document.createElement('div');
        grupo.className = 'mesas-grupo';
        grupo.dataset.area = area;
        const livres = daArea.filter((mesa) => mesa.estado_visual === 'livre').length;
        grupo.innerHTML = `
            <div class="mesas-grupo-titulo"><h3>${AREAS_MESA[area]}</h3><small>${livres} de ${daArea.length} livres</small></div>
            <div class="mesas-grid"></div>
        `;
        const grid = grupo.querySelector('.mesas-grid');
        daArea.forEach((mesa) => criarMesaHTML(mesa, grid));
        container.appendChild(grupo);
    }
    aplicarFiltroArea();
}

function atualizarResumoMesas(mesas) {
    const counts = mesas.reduce((summary, mesa) => {
        summary.livre += mesa.estado_visual === 'livre' ? 1 : 0;
        summary.ocupada += Number(mesa.itens_abertos) > 0 ? 1 : 0;
        summary.fechamento += mesa.estado_visual === 'fechamento_pendente' ? 1 : 0;
        summary.inativa += mesa.estado_visual === 'inativa' ? 1 : 0;
        return summary;
    }, { livre: 0, ocupada: 0, fechamento: 0, inativa: 0 });
    document.getElementById('countLivre').textContent = String(counts.livre);
    document.getElementById('countOcupada').textContent = String(counts.ocupada);
    document.getElementById('countClosing').textContent = String(counts.fechamento);
    document.getElementById('countInactive').textContent = String(counts.inativa);
}

// ===== FUNÇÃO PARA ABRIR MESA (CARREGA PEDIDOS) =====
async function abrirMesa(section) {
    const versaoSelecao = versaoSelecaoImpressao;
    const mesaIdAtual = Number(section.dataset.id);
    if (mesaIdDaSelecaoImpressao !== mesaIdAtual) {
        mesaIdDaSelecaoImpressao = mesaIdAtual;
        pedidosDesmarcadosParaImpressao = new Set();
        gruposExpandidos = new Set();
        transferenciaAberta = false;
        selecaoTransferencia = new Map();
    }
    mesaSelecionada = section;
    marcarMesaSelecionada(mesaIdAtual);

    // Carrega os pedidos do banco
    try {
        const mesaId = parseInt(section.dataset.id);
        if (mesaId && !isNaN(mesaId)) {
            const response = await window.apiFetch(`${API_BASE_URL}/pedidos/${mesaId}`);
            
            if (response.ok) {
                const pedidosDoBanco = await response.json();
                
                // Converte para o formato do frontend
                section.pedidos = pedidosDoBanco.map(p => ({
                    id: p.comida_id,
                    pedido_id: p.id,
                    nome: p.comida_nome || p.nome,
                    preco: parseFloat(p.preco_unitario),
                    quantidade: p.quantidade,
                    observacao: p.observacao || '',
                    status: p.status
                }));
            } else {
                section.pedidos = section.pedidos || [];
            }
        } else {
            section.pedidos = section.pedidos || [];
        }
    } catch (error) {
        console.error('Erro ao carregar pedidos:', error);
        section.pedidos = section.pedidos || [];
    }
    // Pagamentos parciais já feitos nesta conta (valor y dos itens x).
    section.contaParcial = null;
    if (Number(section.dataset.pagoParcial) > 0 && section.pedidos.length) {
        try {
            const resposta = await window.apiFetch(`${API_BASE_URL}/caixa/contas/${Number(section.dataset.id)}`);
            if (resposta.ok) section.contaParcial = await resposta.json();
        } catch (error) {
            console.error('Erro ao carregar pagamentos parciais:', error);
        }
    }
    if (versaoSelecao !== versaoSelecaoImpressao) return;

    const idsDosPedidos = new Set((section.pedidos || []).map((pedido) => Number(pedido.pedido_id)));
    pedidosDesmarcadosParaImpressao = new Set([...pedidosDesmarcadosParaImpressao]
        .filter((id) => idsDosPedidos.has(id)));

    // ===== RENDERIZA O PAINEL =====
    const painel = document.getElementById('painel');
    const total = section.pedidos?.reduce((acc, p) => acc + (p.preco * p.quantidade), 0) || 0;
    const qtdItens = (section.pedidos || []).reduce((sum, item) => sum + Number(item.quantidade || 0), 0);
    const status = qtdItens > 0 ? 'ocupada' : 'livre';
    const estadoVisual = qtdItens > 0 ? section.dataset.estadoVisual || 'ocupada' : 'livre';
    const statusLabel = {
        livre: '⚪ Livre',
        ocupada: '🟢 Ocupada',
        inativa: '🟡 Sem novos pedidos',
        fechamento_pendente: '🔴 Impressa / parcial'
    }[estadoVisual] || 'Ocupada';
    const idleMinutes = section.dataset.minutosSemPedido === ''
        ? null : Number(section.dataset.minutosSemPedido);

    
    let listaPedidos = '';
    if (section.pedidos && section.pedidos.length > 0) {
        const grouped = new Map();
        for (const pedido of section.pedidos) {
            const key = JSON.stringify([pedido.nome, pedido.preco, pedido.observacao, pedido.status]);
            if (!grouped.has(key)) grouped.set(key, []);
            grouped.get(key).push(pedido);
        }
        listaPedidos = [...grouped.values()].map((group) => {
            const first = group[0];
            const totalQuantity = group.reduce((sum, item) => sum + Number(item.quantidade), 0);
            const subtotal = group.reduce((sum, item) => sum + Number(item.preco) * Number(item.quantidade), 0);
            const chaveGrupo = JSON.stringify([first.nome, first.preco, first.observacao, first.status]);
            const expandido = gruposExpandidos.has(chaveGrupo);
            return `
            <div class="pedido-item${expandido ? ' pedido-item-aberto' : ''}" data-grupo="${escaparHtml(chaveGrupo)}">
                <label class="pedido-selecao-produto" title="Selecionar produto no fechamento impresso">
                    <input class="pedido-selecao pedido-selecao-grupo" type="checkbox" checked aria-label="Selecionar ${escaparHtml(first.nome)}">
                </label>
                <div class="pedido-info">
                    <span class="pedido-nome">${escaparHtml(first.nome)}</span>
                    <span class="pedido-qtd">${totalQuantity}x</span>
                </div>
                <div class="pedido-direita">
                    <span class="pedido-preco">${formatMoney(subtotal)}</span>
                </div>
                <button class="pedido-toggle" type="button" aria-expanded="${expandido}" aria-label="Mostrar ou ocultar detalhes de ${escaparHtml(first.nome)}">${expandido ? '⌃' : '⌄'}</button>
                <div class="pedido-unidades">${group.map((pedido) => `
                    <div class="pedido-unidade">
                        <label><input class="pedido-selecao" type="checkbox" data-pedido-selecao="${Number(pedido.pedido_id)}" ${pedidosDesmarcadosParaImpressao.has(Number(pedido.pedido_id)) ? '' : 'checked'} aria-label="Selecionar ${escaparHtml(pedido.nome)} no fechamento impresso"> ${Number(pedido.quantidade)}x ${escaparHtml(pedido.nome)}</label>
                        ${pedido.observacao ? `<span>${escaparHtml(pedido.observacao)}</span>` : ''}
                        ${pedido.status !== 'cancelado' ? `<div class="pedido-remocoes"><button class="btn-remover-unidade" type="button" aria-label="Remover uma unidade" data-action="remover-unidade" data-id="${Number(pedido.pedido_id)}">Remover 1</button></div>` : ''}
                    </div>
                `).join('')}</div>
                ${pedidoPodeRemoverTodas(group) ? `<button class="danger btn-remover-item pedido-remover-todas" type="button" data-action="remover-grupo" data-ids="${group.map((pedido) => Number(pedido.pedido_id)).join(',')}">Remover todas</button>` : ''}
            </div>
        `;
        }).join('');
    } else {
        listaPedidos = `
            <div class="sem-itens">
                🍽️ Nenhum pedido ainda
            </div>
        `;
    }

    painel.innerHTML = `
        <div class="painel-ativo">
            <div class="painel-header">
                <div>
                    <h2>${escaparHtml(section.querySelector('h2').textContent)}</h2>
                    <div class="painel-status">
                        <span class="status-item">Status: <span class="status-${status}">${statusLabel}</span></span>
                        <span class="status-item">Itens: <strong>${qtdItens}</strong></span>
                        ${idleMinutes !== null && qtdItens > 0 ? `<span class="status-item">Sem novos pedidos há <strong>${idleMinutes} minutos</strong></span>` : ''}
                    </div>
                </div>
                <button class="btn-fechar-painel" type="button" data-action="fechar-painel" aria-label="Fechar painel">✕</button>
            </div>

            <div class="lista-pedidos">
                <div class="lista-pedidos-topo">
                    <h3>📝 Pedidos</h3>
                    ${section.pedidos?.length ? `<button class="btn-transferir" type="button" data-action="abrir-transferencia" aria-expanded="${transferenciaAberta}" title="Transferir os itens selecionados para outra mesa">⇆ Transferir</button>` : ''}
                </div>
                ${section.pedidos?.length && transferenciaAberta ? caixaTransferenciaHtml(section) : ''}
                ${section.pedidos?.length ? `<label class="selecionar-todos-itens"><input id="selecionarTodosPedidos" type="checkbox" ${pedidosDesmarcadosParaImpressao.size === 0 ? 'checked' : ''}> Selecionar todos</label>` : ''}
                ${listaPedidos}
            </div>

            <div class="painel-conta">
                ${resumoParcialHtml(section.contaParcial)}
                <div class="bill-lines">
                    <div class="bill-line"><span>${section.contaParcial ? 'Restante' : 'Subtotal'}</span><strong data-conta="subtotal">${formatMoney(total)}</strong></div>
                    <div class="bill-line is-muted"><span>Serviço (${window.Bill.FEE_PERCENT}%)</span><strong data-conta="taxa">${formatMoney(window.Bill.feeCents(Math.round(total * 100)) / 100)}</strong></div>
                </div>
                <div class="painel-total">
                    <span class="total-label">Total</span>
                    <span class="total-valor">${formatMoney(window.Bill.compute({ subtotalCents: Math.round(total * 100), chargeFee: true }).totalCents / 100)}</span>
                </div>
            </div>

            <div class="painel-acoes">
                <button class="btn-acao btn-cardapio" type="button" data-action="abrir-cardapio">
                    📋 Cardápio
                </button>
                <button class="btn-acao btn-imprimir" type="button" data-action="imprimir-conta">
                    🖨️ Imprimir
                </button>
                <button class="btn-acao btn-fechar" type="button" data-action="fechar-conta">
                    💰 Fechar
                </button>
            </div>
        </div>
    `;

    painel.querySelectorAll('.pedido-toggle').forEach((toggle) => {
        toggle.addEventListener('click', () => {
            const item = toggle.closest('.pedido-item');
            const aberto = item.classList.toggle('pedido-item-aberto');
            if (aberto) gruposExpandidos.add(item.dataset.grupo);
            else gruposExpandidos.delete(item.dataset.grupo);
            toggle.textContent = aberto ? '⌃' : '⌄';
            toggle.setAttribute('aria-expanded', String(aberto));
        });
    });

    painel.querySelectorAll('.pedido-item').forEach((item) => {
        const grupo = item.querySelector('.pedido-selecao-grupo');
        const checkboxes = [...item.querySelectorAll('[data-pedido-selecao]')];
        grupo?.addEventListener('change', () => {
            checkboxes.forEach((checkbox) => {
                checkbox.checked = grupo.checked;
                const id = Number(checkbox.dataset.pedidoSelecao);
                if (grupo.checked) pedidosDesmarcadosParaImpressao.delete(id);
                else pedidosDesmarcadosParaImpressao.add(id);
            });
            atualizarEstadoSelecao(painel);
            atualizarTotalSelecionado(painel, section.pedidos);
        });
    });

    const selecionarTodos = document.getElementById('selecionarTodosPedidos');
    if (selecionarTodos) {
        selecionarTodos.indeterminate = pedidosDesmarcadosParaImpressao.size > 0
            && pedidosDesmarcadosParaImpressao.size < section.pedidos.length;
        selecionarTodos.addEventListener('change', () => {
            pausarAtualizacaoAposSelecao();
            painel.querySelectorAll('[data-pedido-selecao]').forEach((checkbox) => {
                checkbox.checked = selecionarTodos.checked;
                const id = Number(checkbox.dataset.pedidoSelecao);
                if (selecionarTodos.checked) pedidosDesmarcadosParaImpressao.delete(id);
                else pedidosDesmarcadosParaImpressao.add(id);
            });
            atualizarTotalSelecionado(painel, section.pedidos);
        });
        painel.querySelectorAll('[data-pedido-selecao]').forEach((checkbox) => {
            checkbox.addEventListener('change', () => {
                pausarAtualizacaoAposSelecao();
                const id = Number(checkbox.dataset.pedidoSelecao);
                if (checkbox.checked) pedidosDesmarcadosParaImpressao.delete(id);
                else pedidosDesmarcadosParaImpressao.add(id);
                atualizarEstadoSelecao(painel);
                atualizarTotalSelecionado(painel, section.pedidos);
            });
        });
    }

    ligarCaixaTransferencia(painel, section);
    atualizarStatusMesa(section);
}

function atualizarEstadoSelecao(painel) {
    const selecionarTodos = painel.querySelector('#selecionarTodosPedidos');
    const checkboxes = [...painel.querySelectorAll('[data-pedido-selecao]')];
    if (selecionarTodos) {
        selecionarTodos.checked = checkboxes.length > 0 && checkboxes.every((item) => item.checked);
        selecionarTodos.indeterminate = checkboxes.some((item) => item.checked) && !selecionarTodos.checked;
    }
    painel.querySelectorAll('.pedido-item').forEach((item) => {
        const itens = [...item.querySelectorAll('[data-pedido-selecao]')];
        const grupo = item.querySelector('.pedido-selecao-grupo');
        if (!grupo || !itens.length) return;
        grupo.checked = itens.every((checkbox) => checkbox.checked);
        grupo.indeterminate = itens.some((checkbox) => checkbox.checked) && !grupo.checked;
    });
}

function atualizarTotalSelecionado(painel, pedidos) {
    const idsSelecionados = new Set([...painel.querySelectorAll('[data-pedido-selecao]:checked')]
        .map((checkbox) => Number(checkbox.dataset.pedidoSelecao)));
    const subtotalCentavos = pedidos.reduce((sum, pedido) => idsSelecionados.has(Number(pedido.pedido_id))
        ? sum + Math.round(pedido.preco * 100) * pedido.quantidade
        : sum, 0);
    const conta = window.Bill.compute({ subtotalCents: subtotalCentavos, chargeFee: true });
    const subtotalEl = painel.querySelector('[data-conta="subtotal"]');
    const taxaEl = painel.querySelector('[data-conta="taxa"]');
    const totalEl = painel.querySelector('.painel-total .total-valor');
    if (subtotalEl) subtotalEl.textContent = formatMoney(conta.subtotalCents / 100);
    if (taxaEl) taxaEl.textContent = formatMoney(conta.feeCents / 100);
    if (totalEl) totalEl.textContent = formatMoney(conta.totalCents / 100);
}

/** "Já pago R$ y" (recolhido), com os itens de cada pagamento parcial ao abrir. */
function resumoParcialHtml(conta) {
    if (!conta || !Number(conta.total_pago_parcial)) return '';
    const pagamentos = conta.pagamentos_parciais || [];
    return `
        <details class="painel-parcial">
            <summary>
                <span>Consumo total ${formatMoney(conta.consumo_total)}</span>
                <strong>Já pago ${formatMoney(conta.total_pago_parcial)}</strong>
            </summary>
            ${window.Bill.partialsHtml(pagamentos)}
        </details>`;
}

// ===== TRANSFERIR ITENS PARA OUTRA MESA =====
/** Itens da mesa agrupados como no painel; cada grupo junta linhas iguais do banco. */
function gruposParaTransferencia(section) {
    const grupos = new Map();
    for (const pedido of section.pedidos || []) {
        const chave = JSON.stringify([pedido.nome, pedido.preco, pedido.observacao, pedido.status]);
        if (!grupos.has(chave)) grupos.set(chave, { chave, nome: pedido.nome, observacao: pedido.observacao, preco: pedido.preco, linhas: [], total: 0 });
        const grupo = grupos.get(chave);
        grupo.linhas.push({ id: Number(pedido.pedido_id), quantidade: Number(pedido.quantidade) });
        grupo.total += Number(pedido.quantidade);
    }
    // Descarta seleções de itens que não existem mais e limita ao que está em aberto.
    for (const [chave, quantidade] of selecaoTransferencia) {
        const grupo = grupos.get(chave);
        if (!grupo || quantidade <= 0) selecaoTransferencia.delete(chave);
        else selecaoTransferencia.set(chave, Math.min(quantidade, grupo.total));
    }
    return [...grupos.values()];
}

function caixaTransferenciaHtml(section) {
    const mesaAtual = Number(section.dataset.id);
    const destinoAnterior = document.getElementById('transferirDestino')?.value;
    const opcoes = cartoesDeMesa()
        .filter((cartao) => Number(cartao.dataset.id) !== mesaAtual)
        .sort((a, b) => Number(a.dataset.numero) - Number(b.dataset.numero))
        .map((cartao) => `<option value="${Number(cartao.dataset.id)}" ${cartao.dataset.id === destinoAnterior ? 'selected' : ''}>Mesa ${escaparHtml(cartao.dataset.numero)} · ${escaparHtml(rotuloEstadoMesa(cartao))}</option>`)
        .join('');
    if (!opcoes) {
        return `<div class="transferir-box" role="group" aria-label="Transferir itens">
            <small>Não há outra mesa ativa para receber os itens.</small>
            <button class="btn-transferir-cancelar" type="button" data-action="cancelar-transferencia">Fechar</button>
        </div>`;
    }
    const grupos = gruposParaTransferencia(section);
    return `
        <div class="transferir-box" role="group" aria-label="Transferir itens">
            <strong class="transferir-titulo">Escolha os itens que vão mudar de mesa</strong>
            <label class="transferir-todos"><input type="checkbox" data-transferir-todos> ⇆ Selecionar todos</label>
            <div class="transferir-itens">${grupos.map((grupo) => {
                const quantidade = selecaoTransferencia.get(grupo.chave) || 0;
                return `
                <div class="transferir-item${quantidade ? ' is-marcado' : ''}" data-transferir-grupo="${escaparHtml(grupo.chave)}" data-max="${grupo.total}">
                    <label class="transferir-item-nome">
                        <input type="checkbox" data-transferir-marcar ${quantidade ? 'checked' : ''} aria-label="Transferir ${escaparHtml(grupo.nome)}">
                        <span>${escaparHtml(grupo.nome)}${grupo.observacao ? `<small>${escaparHtml(grupo.observacao)}</small>` : ''}</span>
                    </label>
                    <div class="transferir-qtd" ${grupo.total > 1 ? '' : 'hidden'}>
                        <button type="button" data-transferir-delta="-1" aria-label="Menos uma unidade de ${escaparHtml(grupo.nome)}">−</button>
                        <span data-transferir-qtd>${quantidade}</span><small>/${grupo.total}</small>
                        <button type="button" data-transferir-delta="1" aria-label="Mais uma unidade de ${escaparHtml(grupo.nome)}">+</button>
                    </div>
                </div>`;
            }).join('')}</div>
            <label for="transferirDestino">Para a mesa</label>
            <select id="transferirDestino">${opcoes}</select>
            <div class="transferir-acoes">
                <button class="btn-transferir-confirmar" type="button" data-action="confirmar-transferencia" disabled>⇆ Transferir</button>
                <button class="btn-transferir-cancelar" type="button" data-action="cancelar-transferencia">Cancelar</button>
            </div>
            <small>Só as unidades ainda não pagas mudam de mesa.</small>
        </div>`;
}

/** Atualiza contadores, caixinhas e o botão sem redesenhar o painel. */
function atualizarCaixaTransferencia(caixa) {
    let unidades = 0;
    const linhas = [...caixa.querySelectorAll('[data-transferir-grupo]')];
    for (const linha of linhas) {
        const quantidade = selecaoTransferencia.get(linha.dataset.transferirGrupo) || 0;
        unidades += quantidade;
        linha.classList.toggle('is-marcado', quantidade > 0);
        linha.querySelector('[data-transferir-marcar]').checked = quantidade > 0;
        linha.querySelector('[data-transferir-qtd]').textContent = String(quantidade);
    }
    const todos = caixa.querySelector('[data-transferir-todos]');
    const completos = linhas.filter((linha) => (selecaoTransferencia.get(linha.dataset.transferirGrupo) || 0) === Number(linha.dataset.max));
    todos.checked = linhas.length > 0 && completos.length === linhas.length;
    todos.indeterminate = unidades > 0 && !todos.checked;
    const botao = caixa.querySelector('[data-action="confirmar-transferencia"]');
    botao.disabled = transferindoItens || unidades === 0;
    botao.textContent = unidades ? `⇆ Transferir ${unidades} ${unidades === 1 ? 'item' : 'itens'}` : '⇆ Transferir';
}

function ligarCaixaTransferencia(painel) {
    const caixa = painel.querySelector('.transferir-box');
    if (!caixa?.querySelector('[data-transferir-todos]')) return;
    const definir = (linha, quantidade) => {
        const limitada = Math.max(0, Math.min(Number(linha.dataset.max), quantidade));
        if (limitada) selecaoTransferencia.set(linha.dataset.transferirGrupo, limitada);
        else selecaoTransferencia.delete(linha.dataset.transferirGrupo);
    };
    caixa.addEventListener('change', (event) => {
        pausarAtualizacaoAposSelecao();
        if (event.target.matches('[data-transferir-todos]')) {
            caixa.querySelectorAll('[data-transferir-grupo]').forEach((linha) =>
                definir(linha, event.target.checked ? Number(linha.dataset.max) : 0));
        } else if (event.target.matches('[data-transferir-marcar]')) {
            const linha = event.target.closest('[data-transferir-grupo]');
            definir(linha, event.target.checked ? Number(linha.dataset.max) : 0);
        }
        atualizarCaixaTransferencia(caixa);
    });
    caixa.addEventListener('click', (event) => {
        const botao = event.target.closest('[data-transferir-delta]');
        if (!botao) return;
        pausarAtualizacaoAposSelecao();
        const linha = botao.closest('[data-transferir-grupo]');
        definir(linha, (selecaoTransferencia.get(linha.dataset.transferirGrupo) || 0) + Number(botao.dataset.transferirDelta));
        atualizarCaixaTransferencia(caixa);
    });
    atualizarCaixaTransferencia(caixa);
}

function alternarTransferencia(aberta) {
    if (!mesaSelecionada) return;
    transferenciaAberta = aberta;
    if (!aberta) selecaoTransferencia = new Map();
    abrirMesa(mesaSelecionada);
}

async function confirmarTransferencia() {
    if (!mesaSelecionada || transferindoItens) return;
    const painel = document.getElementById('painel');
    const destino = Number(painel.querySelector('#transferirDestino')?.value);
    // Distribui a quantidade de cada produto pelas linhas do banco, na ordem em que foram pedidas.
    const itemIds = [];
    const itemQuantities = {};
    let unidades = 0;
    for (const grupo of gruposParaTransferencia(mesaSelecionada)) {
        let restante = selecaoTransferencia.get(grupo.chave) || 0;
        for (const linha of grupo.linhas) {
            if (restante <= 0) break;
            const quantidade = Math.min(restante, linha.quantidade);
            itemIds.push(linha.id);
            itemQuantities[linha.id] = quantidade;
            restante -= quantidade;
            unidades += quantidade;
        }
    }
    if (!itemIds.length) {
        alert('Marque os itens que vão para a outra mesa.');
        return;
    }
    const cartaoDestino = cartaoDaMesa(destino);
    if (!confirm(`Transferir ${unidades} ${unidades === 1 ? 'item' : 'itens'} da mesa ${mesaSelecionada.dataset.numero} para a mesa ${cartaoDestino?.dataset.numero ?? ''}?`)) return;
    transferindoItens = true;
    painel.querySelector('[data-action="confirmar-transferencia"]')?.setAttribute('disabled', '');
    try {
        const response = await window.apiFetch(`${API_BASE_URL}/mesas/${Number(mesaSelecionada.dataset.id)}/transferir`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mesa_destino_id: destino, item_ids: itemIds, item_quantities: itemQuantities })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `Falha ao transferir (${response.status})`);
        transferenciaAberta = false;
        selecaoTransferencia = new Map();
        pausaAtualizacaoSelecaoAte = 0; // a lista precisa recarregar já
        showToast(result.message, 'success');
        await carregarMesas();
        const origem = document.querySelector(`#mesas [data-id="${Number(result.mesa_origem.id)}"]`);
        if (origem) await abrirMesa(origem);
    } catch (error) {
        alert(`Não foi possível transferir: ${error.message}`);
    } finally {
        transferindoItens = false;
        const caixa = painel.querySelector('.transferir-box');
        if (caixa?.querySelector('[data-transferir-todos]')) atualizarCaixaTransferencia(caixa);
    }
}

// ===== ATUALIZAR STATUS VISUAL DA MESA =====
function atualizarStatusMesa(section) {
    if (!section) return;
    const qtd = (section.pedidos || []).reduce((soma, pedido) => soma + Number(pedido.quantidade || 0), 0);
    const total = section.pedidos?.reduce((acc, p) => acc + (p.preco * p.quantidade), 0) || 0;
    section.dataset.itens = qtd;
    section.dataset.total = total;
    section.dataset.estadoVisual = qtd > 0 ? section.dataset.estadoVisual || 'ocupada' : 'livre';
    desenharCartaoMesa(section);
    renderizarMapaMesas();
}

// ===== FUNÇÕES DO CARDÁPIO =====
async function abrirCardapio() {
    if (!mesaSelecionada) {
        alert('Selecione uma mesa primeiro!');
        return;
    }
    mesaAtualParaPedido = mesaSelecionada;
    const mesaId = Number(mesaAtualParaPedido.dataset.id);
    if (rascunhoMesaId !== mesaId) carregarRascunhoPedido(mesaId);
    document.getElementById('mesasContainer').hidden = true;
    document.getElementById('cardapioContainer').hidden = false;
    renderizarRascunhoPedido();
    // Recarrega sempre: produtos novos ou alterados no estoque aparecem na hora.
    await carregarCardapio();
}

async function carregarCardapio() {
    const container = document.getElementById('listaCardapio');
    container.innerHTML = '<div class="loading">🔄 Carregando cardápio...</div>';
    try {
        const [comidasRes, categoriasRes] = await Promise.all([
            window.apiFetch(`${API_BASE_URL}/food`),
            window.apiFetch(`${API_BASE_URL}/categorias`)
        ]);
        if (!comidasRes.ok || !categoriasRes.ok) throw new Error('Erro ao carregar dados');
        cardapioData = await comidasRes.json();
        categoriasData = await categoriasRes.json();
        renderizarFiltros();
        const filtroExiste = filtroAtual === 'todos'
            || categoriasData.some((categoria) => Number(categoria.id) === Number(filtroAtual));
        filtrarCardapio(filtroExiste ? filtroAtual : 'todos');
    } catch (error) {
        container.innerHTML = `<div class="loading error">❌ ${escaparHtml(error.message)}</div>`;
    }
}

function renderizarFiltros() {
    const container = document.getElementById('filtroCategorias');
    let html = `<button class="filtro-btn ativo" type="button" data-action="filtrar" data-categoria="todos">📋 Todos</button>`;
    categoriasData.forEach(cat => {
        html += `<button class="filtro-btn" type="button" data-action="filtrar" data-categoria="${Number(cat.id)}">${escaparHtml(cat.icone || '📌')} ${escaparHtml(cat.nome)}</button>`;
    });
    container.innerHTML = html;
}

function filtrarCardapio(categoriaId) {
    filtroAtual = categoriaId;
    document.querySelectorAll('.filtro-btn').forEach(btn => {
        btn.classList.remove('ativo');
        if (btn.getAttribute('data-categoria') === String(categoriaId)) btn.classList.add('ativo');
    });
    renderizarCardapio(categoriaId);
}

function renderizarCardapio(categoriaId) {
    const container = document.getElementById('listaCardapio');
    let itensFiltrados = cardapioData;
    if (categoriaId !== 'todos') {
        itensFiltrados = cardapioData.filter(item => Number(item.categoria_id) === Number(categoriaId));
    }
    if (!itensFiltrados || itensFiltrados.length === 0) {
        container.innerHTML = '<div class="sem-itens grid-wide">🍽️ Nenhum item disponível nesta categoria</div>';
        return;
    }
    if (categoriaId !== 'todos') {
        container.innerHTML = itensFiltrados.map(item => renderizarItem(item)).join('');
        return;
    }
    let html = '';
    const categoriasComItens = categoriasData.filter(cat => cardapioData.some(item => item.categoria_id === cat.id));
    categoriasComItens.forEach(cat => {
        const itensDaCategoria = cardapioData.filter(item => item.categoria_id === cat.id);
        html += `<div class="categoria-secao"><h3><span class="icone-cat">${escaparHtml(cat.icone || '📌')}</span> ${escaparHtml(cat.nome)} <span class="categoria-count">${itensDaCategoria.length} itens</span></h3></div>`;
        html += itensDaCategoria.map(item => renderizarItem(item)).join('');
    });
    container.innerHTML = html;
}

function renderizarItem(item) {
    const quantidadeAtual = itensPedidoEmMontagem
        .filter(linha => Number(linha.comida_id) === Number(item.id))
        .reduce((total, linha) => total + linha.quantidade, 0);
    const indisponivel = item.disponivel === false;
    return `
        <div class="cardapio-item ${indisponivel ? 'indisponivel' : ''}">
            ${quantidadeAtual > 0 ? `<div class="item-badge">${quantidadeAtual}</div>` : ''}
            ${item.foto_url ? `<img class="item-foto" src="${escaparHtml(item.foto_url)}" alt="" loading="lazy">` : ''}
            <div class="item-nome">${escaparHtml(item.nome)}</div>
            ${item.descricao ? `<div class="item-descricao">${escaparHtml(item.descricao)}</div>` : ''}
            <div class="item-preco">${formatMoney(item.preco)}</div>
            ${indisponivel ? '<div class="item-indisponivel">Indisponível</div>'
                : item.estoque_disponivel !== null && item.estoque_disponivel !== undefined && item.estoque_disponivel <= 5
                    ? `<div class="item-estoque-baixo">Restam ${Math.floor(item.estoque_disponivel)}</div>` : ''}
            <button class="primary btn-adicionar-item" type="button" data-action="adicionar-item" data-id="${Number(item.id)}" ${envioPedidoPendente || indisponivel ? 'disabled' : ''}>${indisponivel ? 'Indisponível' : '➕ Adicionar'}</button>
        </div>
    `;
}

// Guarda o produto no rascunho local; nenhum pedido é enviado antes da confirmação.
function adicionarItemMesa(id, botao) {
    if (!mesaAtualParaPedido) {
        alert('Erro: Mesa não selecionada!');
        return;
    }
    if (envioPedidoPendente) {
        alert('Existe um envio pendente. Reenvie o mesmo pedido antes de alterá-lo.');
        return;
    }

    const item = cardapioData.find(food => Number(food.id) === Number(id));
    if (!item) {
        alert('Item não encontrado!');
        return;
    }
    const mesaId = Number(mesaAtualParaPedido.dataset.id);
    if (!Number.isInteger(mesaId) || mesaId <= 0) {
        alert('Erro: Mesa não tem ID válido!');
        return;
    }

    if (item.disponivel === false) {
        showToast(`${item.nome} está indisponível (sem estoque).`, 'error');
        return;
    }
    if (item.estoque_disponivel !== null && item.estoque_disponivel !== undefined) {
        const noRascunho = itensPedidoEmMontagem.filter((linha) => Number(linha.comida_id) === Number(item.id))
            .reduce((total, linha) => total + linha.quantidade, 0);
        if (noRascunho + 1 > Math.floor(item.estoque_disponivel)) {
            showToast(`Estoque insuficiente de ${item.nome}: restam ${Math.floor(item.estoque_disponivel)}.`, 'error');
            return;
        }
    }
    const draftLine = itensPedidoEmMontagem.find((line) =>
        Number(line.comida_id) === Number(item.id) && line.observacao === '');
    if (draftLine) draftLine.quantidade += 1;
    else {
        itensPedidoEmMontagem.push({
            comida_id: Number(item.id),
            nome: item.nome,
            preco: Number(item.preco),
            quantidade: 1,
            observacao: ''
        });
    }
    salvarRascunhoPedido();
    renderizarRascunhoPedido();
    renderizarCardapio(filtroAtual);
    if (botao) {
        botao.textContent = '✅ No pedido';
        setTimeout(() => {
            if (botao.isConnected) botao.textContent = '➕ Adicionar';
        }, 800);
    }
}

function renderizarRascunhoPedido() {
    const painel = document.getElementById('painel');
    if (!painel || !mesaAtualParaPedido) return;

    const nomeMesa = `Mesa ${escaparHtml(mesaAtualParaPedido.dataset.numero || '')}`;
    const total = itensPedidoEmMontagem.reduce((soma, item) => soma + item.preco * item.quantidade, 0);
    const bloqueado = Boolean(envioPedidoPendente);
    const linhas = itensPedidoEmMontagem.map((item, index) => `
        <div class="rascunho-linha">
            <div class="rascunho-linha-cabecalho">
                <strong>${escaparHtml(item.nome)}</strong>
                <button type="button" class="rascunho-remover" data-action="remover-rascunho" data-index="${index}" aria-label="Remover ${escaparHtml(item.nome)}" ${bloqueado ? 'disabled' : ''}>×</button>
            </div>
            <div class="rascunho-linha-controles">
                <div class="rascunho-qtd" role="group" aria-label="Quantidade de ${escaparHtml(item.nome)}">
                    <button type="button" data-action="rascunho-qtd" data-delta="-1" data-index="${index}" aria-label="Diminuir" ${bloqueado || item.quantidade <= 1 ? 'disabled' : ''}>−</button>
                    <input type="number" min="1" step="1" inputmode="numeric" value="${item.quantidade}" data-rascunho-campo="quantidade" data-index="${index}" aria-label="Quantidade" ${bloqueado ? 'disabled' : ''}>
                    <button type="button" data-action="rascunho-qtd" data-delta="1" data-index="${index}" aria-label="Aumentar" ${bloqueado ? 'disabled' : ''}>+</button>
                </div>
                <span class="rascunho-subtotal">${formatMoney(item.preco * item.quantidade)}</span>
            </div>
            <textarea class="rascunho-obs" rows="1" maxlength="500" placeholder="Observação (ex.: sem queijo)" aria-label="Observação de ${escaparHtml(item.nome)}" data-rascunho-campo="observacao" data-index="${index}" ${bloqueado ? 'disabled' : ''}>${escaparHtml(item.observacao)}</textarea>
        </div>
    `).join('');

    painel.innerHTML = `
        <section class="manager-order-draft" aria-labelledby="rascunho-titulo">
            <div class="rascunho-cabecalho">
                <h2 id="rascunho-titulo">Pedido em montagem</h2>
                <p class="rascunho-mesa">${nomeMesa}</p>
            </div>
            ${envioPedidoPendente ? '<p class="rascunho-aviso">Envio sem confirmação. Reenvie para confirmar sem duplicar o pedido.</p>' : ''}
            <div class="rascunho-itens">
                ${linhas || '<p class="rascunho-vazio">Selecione os produtos no cardápio para montar o pedido.</p>'}
            </div>
            <div class="rascunho-total"><strong>Total:</strong><strong>${formatMoney(total)}</strong></div>
            <button type="button" class="primary rascunho-enviar" data-action="enviar-pedido" ${!itensPedidoEmMontagem.length ? 'disabled' : ''}>
                ${envioPedidoPendente ? '🔄 Reenviar pedido' : '📨 Enviar pedido completo'}
            </button>
        </section>
    `;
}

function atualizarItemRascunho(index, campo, valor) {
    if (envioPedidoPendente || !itensPedidoEmMontagem[index]) return;
    if (campo === 'quantidade') {
        const quantidade = Number.parseInt(valor, 10);
        if (!Number.isSafeInteger(quantidade) || quantidade < 1) {
            showToast('Informe uma quantidade inteira maior que zero.', 'error');
            renderizarRascunhoPedido();
            return;
        }
        const linha = itensPedidoEmMontagem[index];
        const produto = cardapioData.find((food) => Number(food.id) === Number(linha.comida_id));
        if (produto && produto.estoque_disponivel !== null && produto.estoque_disponivel !== undefined) {
            const outrasLinhas = itensPedidoEmMontagem
                .filter((outra, i) => i !== index && Number(outra.comida_id) === Number(linha.comida_id))
                .reduce((total, outra) => total + outra.quantidade, 0);
            if (outrasLinhas + quantidade > Math.floor(produto.estoque_disponivel)) {
                showToast(`Estoque insuficiente de ${produto.nome}: restam ${Math.floor(produto.estoque_disponivel)}.`, 'error');
                renderizarRascunhoPedido();
                return;
            }
        }
        itensPedidoEmMontagem[index].quantidade = quantidade;
    } else if (campo === 'observacao') {
        itensPedidoEmMontagem[index].observacao = String(valor).trim();
    }
    salvarRascunhoPedido();
    renderizarRascunhoPedido();
    renderizarCardapio(filtroAtual);
}

function removerItemRascunho(index) {
    if (envioPedidoPendente || !itensPedidoEmMontagem[index]) return;
    itensPedidoEmMontagem.splice(index, 1);
    salvarRascunhoPedido();
    renderizarRascunhoPedido();
    renderizarCardapio(filtroAtual);
}

// Envia todas as linhas juntas e reaproveita a mesma chave se a resposta se perder.
async function enviarPedidoMontado() {
    if (!mesaAtualParaPedido || !itensPedidoEmMontagem.length) return;
    const mesaId = Number(mesaAtualParaPedido.dataset.id);
    if (!Number.isInteger(mesaId) || mesaId <= 0) {
        alert('Erro: Mesa não tem ID válido!');
        return;
    }

    if (!envioPedidoPendente) {
        if (itensPedidoEmMontagem.length > 50) {
            alert('O pedido pode conter no máximo 50 itens.');
            return;
        }
        envioPedidoPendente = {
            key: window.createRequestId(),
            body: {
                mesa_id: mesaId,
                itens: itensPedidoEmMontagem.map(({ comida_id, quantidade, observacao }) => ({
                    comida_id,
                    quantidade,
                    observacao
                }))
            }
        };
        sessionStorage.setItem(chaveEnvioPendente(mesaId), JSON.stringify(envioPedidoPendente));
    }

    const botao = document.querySelector('.rascunho-enviar');
    if (botao) {
        botao.disabled = true;
        botao.textContent = 'Enviando...';
    }
    try {
        const response = await window.apiFetch(`${API_BASE_URL}/pedidos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': envioPedidoPendente.key },
            body: JSON.stringify(envioPedidoPendente.body)
        });
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            if (response.status >= 400 && response.status < 500) {
                sessionStorage.removeItem(chaveEnvioPendente(mesaId));
                envioPedidoPendente = null;
            }
            throw new Error(data.error || `Erro ao enviar pedido (${response.status})`);
        }

        const resultado = await response.json();
        const vaiParaCozinha = (resultado.pedidos || []).some((item) => item.status === 'pendente');
        sessionStorage.removeItem(chaveEnvioPendente(mesaId));
        sessionStorage.removeItem(chaveRascunhoPedido(mesaId));
        itensPedidoEmMontagem = [];
        envioPedidoPendente = null;
        rascunhoMesaId = null;
        const numeroMesa = mesaAtualParaPedido?.dataset.numero;
        fecharCardapio();
        showToast(vaiParaCozinha
            ? `✅ Pedido da Mesa ${numeroMesa} enviado para a cozinha`
            : `✅ Pedido da Mesa ${numeroMesa} registrado`);
        await carregarMesas();
    } catch (error) {
        console.error('Erro ao enviar pedido montado:', error);
        renderizarRascunhoPedido();
        showToast(`Erro ao enviar pedido: ${error.message}`, 'error');
    }
}

// ===== FECHAR CARDÁPIO =====
function fecharCardapio() {
    document.getElementById('cardapioContainer').hidden = true;
    document.getElementById('mesasContainer').hidden = false;
    mesaAtualParaPedido = null;
}

// ===== REMOVER ITEM (DELETA/ATUALIZA E ATUALIZA STATUS) =====
// ===== FUNÇÃO PARA REMOVER ITEM =====
function pedidoPodeRemoverTodas(group) {
    return group.some((pedido) => pedido.status !== 'cancelado');
}

async function removerGrupoPedidoDireto(...ids) {
    if (!mesaSelecionada || !ids.length) return;
    if (!window.confirm('Remover todas as unidades deste produto?')) return;
    try {
        for (const id of ids) {
            const response = await window.apiFetch(`${API_BASE_URL}/pedidos/${Number(id)}`, { method: 'DELETE' });
            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error || `Erro ao remover pedido (${response.status})`);
            }
        }
        abrirMesa(mesaSelecionada);
    } catch (error) {
        alert('Erro ao remover pedido: ' + error.message);
    }
}

async function removerItemDireto(id, quantidade = 1) {
    if (!mesaSelecionada) return;

    const index = mesaSelecionada.pedidos.findIndex(p => Number(p.pedido_id) === Number(id));
    if (index === -1) return;

    const pedido = mesaSelecionada.pedidos[index];
    try {
        if (quantidade === null && !window.confirm(`Remover todas as ${pedido.quantidade} unidades de ${pedido.nome}?`)) return;
        const response = await window.apiFetch(`${API_BASE_URL}/pedidos/${pedido.pedido_id}`, {
            method: 'DELETE',
            ...(quantidade === null ? {} : {
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ quantidade })
            })
        });
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.error || `Erro ao remover pedido (${response.status})`);
        }

        abrirMesa(mesaSelecionada);

    } catch (error) {
        alert('Erro ao remover pedido: ' + error.message);
    }
}

// Abre o fechamento da conta embutido no painel da mesa.
async function fecharConta() {
    if (!mesaSelecionada) return;
    await window.abrirCaixaMesa(Number(mesaSelecionada.dataset.id));
}

window.atualizarMesaAposFechamento = async function (mesaId) {
    await carregarMesas();
    const mesaAtualizada = document.querySelector(`#mesas [data-id="${Number(mesaId)}"]`);
    if (mesaAtualizada) await abrirMesa(mesaAtualizada);
};

// ===== FECHAR PAINEL =====
function fecharPainel() {
    const painel = document.getElementById('painel');
    painel.innerHTML = `
        <div class="painel-vazio">
            <span class="icone-vazio">🪑</span>
            <h3>Nenhuma mesa selecionada</h3>
            <p>Clique em uma mesa para visualizar os pedidos</p>
        </div>
    `;
    mesaSelecionada = null;
    marcarMesaSelecionada(null);
}

// ===== IMPRIMIR CONTA =====
async function imprimirConta() {
    if (!mesaSelecionada || !mesaSelecionada.pedidos || mesaSelecionada.pedidos.length === 0) {
        alert('Nenhum pedido para imprimir!');
        return;
    }

    const painel = document.getElementById('painel');
    const idsSelecionados = new Set([...painel.querySelectorAll('[data-pedido-selecao]:checked')]
        .map((checkbox) => Number(checkbox.dataset.pedidoSelecao)));
    const pedidosSelecionados = mesaSelecionada.pedidos.filter((pedido) =>
        !painel.querySelector('[data-pedido-selecao]') || idsSelecionados.has(Number(pedido.pedido_id))
    );
    if (!pedidosSelecionados.length) {
        alert('Selecione ao menos um item para imprimir!');
        return;
    }
    const janela = window.ReceiptPrinter.openWindow();
    if (!janela) {
        alert('Permita a abertura da janela de impressão e tente novamente.');
        return;
    }
    try {
        const response = await window.apiFetch(`${API_BASE_URL}/mesas/${Number(mesaSelecionada.dataset.id)}/impressao`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ item_ids: pedidosSelecionados.map((pedido) => Number(pedido.pedido_id)) })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `Não foi possível registrar a impressão (${response.status})`);
        mesaSelecionada.dataset.impressa = 'true';
        mesaSelecionada.dataset.estadoVisual = 'fechamento_pendente';
        atualizarStatusMesa(mesaSelecionada);
    } catch (error) {
        janela.close();
        alert(`A impressão não foi registrada: ${error.message}`);
        return;
    }

    const subtotalCentavos = pedidosSelecionados.reduce((sum, pedido) =>
        sum + Math.round(pedido.preco * 100) * pedido.quantidade, 0);
    window.ReceiptPrinter.write(janela, {
        mesaNumero: mesaSelecionada.dataset.numero,
        itens: pedidosSelecionados.map((pedido) => ({
            nome: pedido.nome,
            quantidade: pedido.quantidade,
            subtotal: pedido.preco * pedido.quantidade
        })),
        taxaServico: window.Bill.feeCents(subtotalCentavos) / 100,
        jaPago: Number(mesaSelecionada.contaParcial?.total_pago_parcial) || 0
    });
}

// ===== AÇÕES DA TELA (delegação de eventos; a CSP não permite onclick inline) =====
document.addEventListener('click', (event) => {
    const alvo = event.target.closest('[data-action]');
    if (!alvo) return;
    switch (alvo.dataset.action) {
        case 'atualizar-mesas': carregarMesas(); break;
        case 'nova-mesa': adicionarMesa(); break;
        case 'fechar-cardapio': fecharCardapio(); break;
        case 'filtrar': filtrarCardapio(alvo.dataset.categoria === 'todos' ? 'todos' : Number(alvo.dataset.categoria)); break;
        case 'adicionar-item': adicionarItemMesa(Number(alvo.dataset.id), alvo); break;
        case 'remover-rascunho': removerItemRascunho(Number(alvo.dataset.index)); break;
        case 'rascunho-qtd': {
            const item = itensPedidoEmMontagem[Number(alvo.dataset.index)];
            if (item) atualizarItemRascunho(Number(alvo.dataset.index), 'quantidade', item.quantidade + Number(alvo.dataset.delta));
            break;
        }
        case 'enviar-pedido': enviarPedidoMontado(); break;
        case 'remover-unidade': removerItemDireto(Number(alvo.dataset.id), 1); break;
        case 'remover-grupo': removerGrupoPedidoDireto(...alvo.dataset.ids.split(',').map(Number)); break;
        case 'fechar-painel': fecharPainel(); break;
        case 'abrir-cardapio': abrirCardapio(); break;
        case 'imprimir-conta': imprimirConta(); break;
        case 'abrir-transferencia': alternarTransferencia(!transferenciaAberta); break;
        case 'cancelar-transferencia': alternarTransferencia(false); break;
        case 'confirmar-transferencia': confirmarTransferencia(); break;
        case 'fechar-conta': fecharConta(); break;
        case 'voltar-mesa': if (mesaSelecionada) abrirMesa(mesaSelecionada); break;
        case 'trocar-vista': mostrarVistaMesas(alvo.dataset.vista); break;
        case 'filtrar-area': filtrarAreaMesas(alvo.dataset.area); break;
        case 'organizar-mapa': alternarOrganizarMapa(); break;
        case 'desfazer-mapa': desfazerLayoutMapa(); break;
        case 'mapa-formato': trocarFormatoMesaEditando(alvo.dataset.formato); break;
        case 'mapa-posicao-auto': voltarPosicaoAutomatica(); break;
        case 'mapa-fechar-editor': fecharEditorMapa(); break;
        case 'mapa-desativar': desativarMesaEditando(); break;
        case 'reativar-mesa': reativarMesa(alvo.dataset.id); break;
        case 'alternar-area': alternarArea(alvo.dataset.area); break;
        default: break;
    }
});

document.addEventListener('change', (event) => {
    const campo = event.target.closest('[data-rascunho-campo]');
    if (campo) atualizarItemRascunho(Number(campo.dataset.index), campo.dataset.rascunhoCampo, campo.value);
});
// ===== VISTAS: GRADE / MAPA, FILTRO POR ÁREA E ORGANIZAÇÃO DO MAPA =====
const CHAVE_VISTA_MESAS = 'gerenciador-vista-mesas';
const CHAVE_AREA_MESAS = 'gerenciador-area-mesas';
// Retângulos (em % da planta) onde as mesas de cada área são distribuídas automaticamente.
const LIMITES_AREA_MAPA = {
    salao: { x0: 3, x1: 85, y0: 9, y1: 35 },
    areia: { x0: 1, x1: 99, y0: 46, y1: 90 }
};
let vistaMesas = 'grade';
let areaFiltroMesas = 'todas';
let organizandoMapa = false;
let arrastandoMesa = false;

function lerPreferencia(chave) {
    try { return localStorage.getItem(chave); } catch { return null; }
}

function salvarPreferencia(chave, valor) {
    try { localStorage.setItem(chave, valor); } catch { /* navegação privada */ }
}

function cartoesDeMesa() {
    return [...document.querySelectorAll('#mesas .mesa-card')];
}

function selecionarMesaPeloUsuario(section) {
    abrirMesa(section);
    // Em telas estreitas o painel fica abaixo das mesas: leva o usuário até ele.
    if (window.matchMedia('(max-width: 1024px)').matches) {
        document.getElementById('painel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

function marcarMesaSelecionada(mesaId) {
    document.querySelectorAll('.mesa-card.is-selecionada, .mapa-mesa.is-selecionada')
        .forEach((elemento) => elemento.classList.remove('is-selecionada'));
    if (mesaId === null || mesaId === undefined) return;
    document.querySelector(`#mesas [data-id="${Number(mesaId)}"]`)?.classList.add('is-selecionada');
    document.querySelector(`#mesasMapaMesas [data-mesa-id="${Number(mesaId)}"]`)?.classList.add('is-selecionada');
}

function mostrarVistaMesas(vista) {
    vistaMesas = vista === 'mapa' ? 'mapa' : 'grade';
    document.querySelectorAll('[data-action="trocar-vista"]').forEach((botao) => {
        botao.setAttribute('aria-pressed', String(botao.dataset.vista === vistaMesas));
    });
    document.getElementById('mesas').hidden = vistaMesas !== 'grade';
    document.getElementById('mesasMapaWrap').hidden = vistaMesas !== 'mapa';
    document.getElementById('btnOrganizarMapa').hidden = vistaMesas !== 'mapa';
    if (vistaMesas !== 'mapa' && organizandoMapa) alternarOrganizarMapa();
    salvarPreferencia(CHAVE_VISTA_MESAS, vistaMesas);
}

function filtrarAreaMesas(area) {
    areaFiltroMesas = AREAS_MESA[area] ? area : 'todas';
    salvarPreferencia(CHAVE_AREA_MESAS, areaFiltroMesas);
    aplicarFiltroArea();
}

function aplicarFiltroArea() {
    document.querySelectorAll('[data-action="filtrar-area"]').forEach((botao) => {
        botao.setAttribute('aria-pressed', String(botao.dataset.area === areaFiltroMesas));
    });
    document.querySelectorAll('#mesas .mesas-grupo').forEach((grupo) => {
        grupo.hidden = areaFiltroMesas !== 'todas' && grupo.dataset.area !== areaFiltroMesas;
    });
    document.querySelectorAll('#mesasMapaMesas .mapa-mesa').forEach((pino) => {
        pino.classList.toggle('is-filtrada', areaFiltroMesas !== 'todas' && pino.dataset.area !== areaFiltroMesas);
    });
}

/** Área da planta em que um ponto (em %) cai. */
function areaDoPonto(_x, y) {
    return y >= 37.5 ? 'areia' : 'salao';
}

/** Posição de cada mesa: a salva no banco ou uma vaga automática dentro da área. */
// Tamanho aproximado de cada formato no mapa, em % da planta (largura, altura), com folga.
// Espelha css/pages/gerenciador/mapa.css: largura em % da largura; a altura converte pela proporção 16:10.5.
const TAMANHO_FORMATO_MAPA = {
    quadrada: { w: 8.5, h: (8.5 / 1.2) * (16 / 10.5) },
    redonda: { w: 7, h: 7 * (16 / 10.5) },
    retangular: { w: 12.5, h: (12.5 / 2) * (16 / 10.5) }
};
const FOLGA_MAPA = 1.2; // % entre mesas

function tamanhoNoMapa(cartao) {
    const base = TAMANHO_FORMATO_MAPA[cartao.dataset.formato] || TAMANHO_FORMATO_MAPA.quadrada;
    // Na areia o guarda-sol (10.5% de largura) ocupa mais que a mesa.
    if (cartao.dataset.area === 'areia') return { w: Math.max(base.w, 10.5), h: Math.max(base.h, 10.5 * (16 / 10.5)) };
    return base;
}

function sobrepoeNoMapa(a, b) {
    return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + FOLGA_MAPA && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + FOLGA_MAPA;
}

/** Centros de uma grade com `total` vagas dentro da área (linhas desencontradas na areia). */
function vagasDaArea(area, total) {
    const limite = LIMITES_AREA_MAPA[area];
    const largura = limite.x1 - limite.x0;
    const altura = limite.y1 - limite.y0;
    // A planta é mais larga que alta (16:10.5): corrige a proporção ao escolher colunas.
    const proporcao = (largura * 16) / (altura * 10.5);
    const colunas = Math.max(1, Math.min(total, Math.round(Math.sqrt(total * proporcao))));
    const linhas = Math.max(1, Math.ceil(total / colunas));
    const vagas = [];
    for (let indice = 0; indice < total; indice += 1) {
        const coluna = indice % colunas;
        const linha = Math.floor(indice / colunas);
        const deslocamento = area === 'areia' && linha % 2 ? 0.5 : 0;
        vagas.push({
            x: limite.x0 + (largura * Math.min(coluna + 0.5 + deslocamento, colunas)) / (colunas + (area === 'areia' && linhas > 1 ? 0.5 : 0)),
            y: limite.y0 + (altura * (linha + 0.5)) / linhas,
            celula: { w: largura / colunas, h: altura / linhas }
        });
    }
    return vagas;
}

/**
 * Posição de cada mesa: a salva no banco ou uma vaga automática dentro da área.
 * As vagas automáticas desviam das mesas que já têm posição salva: a grade vai
 * ganhando vagas até sobrar espaço livre para todas (sem encolher abaixo do
 * tamanho de uma mesa). Se não couber, usa a grade simples.
 */
function calcularPosicoesMapa(cartoes) {
    const posicoes = new Map();
    for (const cartao of cartoes) {
        if (cartao.dataset.mapaX !== '') {
            posicoes.set(cartao.dataset.id, { x: Number(cartao.dataset.mapaX), y: Number(cartao.dataset.mapaY) });
        }
    }
    for (const area of Object.keys(AREAS_MESA)) {
        const semPosicao = cartoes.filter((c) => c.dataset.area === area && c.dataset.mapaX === '');
        if (semPosicao.length === 0) continue;
        // Mesas fixas de qualquer área contam: uma mesa arrastada pode ficar na borda de outra área.
        const fixas = cartoes
            .filter((c) => c.dataset.mapaX !== '')
            .map((c) => ({ ...posicoes.get(c.dataset.id), ...tamanhoNoMapa(c) }));
        const maior = semPosicao.reduce((acc, c) => {
            const t = tamanhoNoMapa(c);
            return { w: Math.max(acc.w, t.w), h: Math.max(acc.h, t.h) };
        }, { w: 0, h: 0 });
        // 1) Grade que vai ganhando vagas: fica com a que deixa mais vagas livres.
        let melhores = [];
        for (let total = semPosicao.length; total <= semPosicao.length + fixas.length * 4 + 4; total += 1) {
            const vagas = vagasDaArea(area, total);
            if (vagas[0].celula.w < maior.w + FOLGA_MAPA || vagas[0].celula.h < maior.h + FOLGA_MAPA) break;
            const livres = vagas.filter((vaga) => !fixas.some((fixa) => sobrepoeNoMapa({ ...vaga, ...maior }, fixa)));
            if (livres.length > melhores.length) melhores = livres;
            if (livres.length >= semPosicao.length) break;
        }
        // 2) As que não couberam procuram o primeiro ponto livre numa grade fina da área.
        const ocupadas = [...fixas];
        const limite = LIMITES_AREA_MAPA[area];
        semPosicao.forEach((cartao, indice) => {
            const tamanho = tamanhoNoMapa(cartao);
            let ponto = melhores[indice];
            if (ponto && ocupadas.some((o) => sobrepoeNoMapa({ ...ponto, ...tamanho }, o))) ponto = null;
            if (!ponto) {
                for (let y = limite.y0 + tamanho.h / 2; !ponto && y <= limite.y1; y += PASSO_MAPA_Y) {
                    for (let x = limite.x0 + tamanho.w / 2; x <= limite.x1 - tamanho.w / 2; x += PASSO_MAPA_X) {
                        if (!ocupadas.some((o) => sobrepoeNoMapa({ x, y, ...tamanho }, o))) {
                            ponto = { x, y };
                            break;
                        }
                    }
                }
            }
            // Sem espaço livre algum: usa a grade simples (pode encostar; o usuário arrasta).
            if (!ponto) ponto = vagasDaArea(area, semPosicao.length)[indice];
            ocupadas.push({ x: ponto.x, y: ponto.y, ...tamanho });
            posicoes.set(cartao.dataset.id, { x: ponto.x, y: ponto.y });
        });
    }
    return posicoes;
}

function textoPinoMesa(cartao) {
    const estado = cartao.dataset.estadoVisual;
    if (estado === 'livre') return 'livre';
    if (estado === 'fechamento_pendente') return 'conta';
    const minutos = cartao.dataset.minutosSemPedido;
    return minutos === '' ? `${cartao.dataset.itens} itens` : formatarMinutos(Number(minutos));
}

function renderizarMapaMesas() {
    if (arrastandoMesa) return;
    const camada = document.getElementById('mesasMapaMesas');
    if (!camada) return;
    const cartoes = cartoesDeMesa();
    const posicoes = calcularPosicoesMapa(cartoes);
    const selecionadaId = mesaSelecionada ? Number(mesaSelecionada.dataset.id) : null;
    camada.innerHTML = '';
    for (const cartao of cartoes) {
        const { x, y } = posicoes.get(cartao.dataset.id);
        if (cartao.dataset.area === 'areia') {
            const sombra = document.createElement('span');
            sombra.className = 'mapa-guarda-sol';
            sombra.style.left = `${x}%`;
            sombra.style.top = `${y}%`;
            camada.appendChild(sombra);
        }
        const pino = document.createElement('button');
        pino.type = 'button';
        pino.className = `mapa-mesa formato-${cartao.dataset.formato} mesa-estado-${cartao.dataset.estadoVisual}`;
        if (Number(cartao.dataset.id) === selecionadaId) pino.classList.add('is-selecionada');
        pino.dataset.mesaId = cartao.dataset.id;
        pino.dataset.area = cartao.dataset.area;
        pino.style.left = `${x}%`;
        pino.style.top = `${y}%`;
        pino.setAttribute('aria-label', `Mesa ${cartao.dataset.numero}, ${rotuloEstadoMesa(cartao)}`);
        pino.innerHTML = `<b>${escaparHtml(cartao.dataset.numero)}</b><i>${escaparHtml(textoPinoMesa(cartao))}</i>`;
        pino.addEventListener('pointerdown', iniciarArrasteMesa);
        pino.addEventListener('keydown', moverMesaPeloTeclado);
        pino.addEventListener('click', (event) => {
            if (organizandoMapa) {
                event.preventDefault();
                return;
            }
            selecionarMesaPeloUsuario(cartao);
        });
        camada.appendChild(pino);
    }
    aplicarFiltroArea();
    posicionarEditorMapa();
}

// ----- Organizar mapa: arrastar com encaixe, editor da mesa, teclado e desfazer -----
// Passo da grade de encaixe, em % da planta. O passo vertical compensa a proporção 16:10.5
// para que a grade seja quadrada na tela.
const PASSO_MAPA_X = 1.25;
const PASSO_MAPA_Y = (PASSO_MAPA_X * 16) / 10.5;
const LIMITE_MAPA = { x0: 4, x1: 96, y0: 8, y1: 80 };
const FOLGA_ENTRE_MESAS = 4; // px
const ROTULO_FORMATO = { quadrada: 'Quadrada', redonda: 'Redonda', retangular: 'Retangular' };
let mesaEditandoId = null;
const historicoLayout = [];
let salvamentoTecladoPendente = null;

function limitarAoMapa(ponto) {
    return {
        x: Math.min(LIMITE_MAPA.x1, Math.max(LIMITE_MAPA.x0, ponto.x)),
        y: Math.min(LIMITE_MAPA.y1, Math.max(LIMITE_MAPA.y0, ponto.y))
    };
}

function encaixarNaGrade(ponto) {
    return limitarAoMapa({
        x: Math.round(ponto.x / PASSO_MAPA_X) * PASSO_MAPA_X,
        y: Math.round(ponto.y / PASSO_MAPA_Y) * PASSO_MAPA_Y
    });
}

function cartaoDaMesa(mesaId) {
    return document.querySelector(`#mesas [data-id="${Number(mesaId)}"]`);
}

function pinoDaMesa(mesaId) {
    return document.querySelector(`#mesasMapaMesas [data-mesa-id="${Number(mesaId)}"]`);
}

/** Retângulo (px, relativo ao mapa) que o pino ocuparia com o centro no ponto (em %). */
function retanguloDoPino(pino, ponto, caixa) {
    const cx = (ponto.x / 100) * caixa.width;
    const cy = (ponto.y / 100) * caixa.height;
    const meiaL = pino.offsetWidth / 2;
    const meiaA = pino.offsetHeight / 2;
    return { esquerda: cx - meiaL, direita: cx + meiaL, topo: cy - meiaA, base: cy + meiaA };
}

/** Pinos das outras mesas que encostariam no pino se ele ficasse no ponto. */
function pinosEmConflito(pino, ponto) {
    const mapa = document.getElementById('mesasMapa');
    const caixa = mapa.getBoundingClientRect();
    const meu = retanguloDoPino(pino, ponto, caixa);
    return [...document.querySelectorAll('#mesasMapaMesas .mapa-mesa')].filter((outro) => {
        if (outro === pino) return false;
        const r = outro.getBoundingClientRect();
        // getBoundingClientRect inclui o scale do hover; usa o tamanho sem transformação.
        const cx = r.left + r.width / 2 - caixa.left;
        const cy = r.top + r.height / 2 - caixa.top;
        const meiaL = outro.offsetWidth / 2 + FOLGA_ENTRE_MESAS;
        const meiaA = outro.offsetHeight / 2 + FOLGA_ENTRE_MESAS;
        return meu.esquerda < cx + meiaL && meu.direita > cx - meiaL && meu.topo < cy + meiaA && meu.base > cy - meiaA;
    });
}

/** Ponto livre da grade mais próximo, na mesma área. null se não houver por perto. */
function pontoLivreMaisProximo(pino, ponto) {
    const area = areaDoPonto(ponto.x, ponto.y);
    for (let raio = 0; raio <= 12; raio += 1) {
        const candidatos = [];
        for (let dx = -raio; dx <= raio; dx += 1) {
            for (let dy = -raio; dy <= raio; dy += 1) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== raio) continue;
                const candidato = encaixarNaGrade({ x: ponto.x + dx * PASSO_MAPA_X, y: ponto.y + dy * PASSO_MAPA_Y });
                if (areaDoPonto(candidato.x, candidato.y) !== area) continue;
                candidatos.push(candidato);
            }
        }
        candidatos.sort((a, b) => Math.hypot(a.x - ponto.x, a.y - ponto.y) - Math.hypot(b.x - ponto.x, b.y - ponto.y));
        const livre = candidatos.find((candidato) => pinosEmConflito(pino, candidato).length === 0);
        if (livre) return livre;
    }
    return null;
}

function marcarAreaAlvo(area) {
    document.querySelectorAll('#mesasMapa .mapa-area').forEach((elemento) => {
        elemento.classList.toggle('is-alvo', area !== null && elemento.classList.contains(`mapa-area-${area}`));
    });
}

function alternarOrganizarMapa() {
    organizandoMapa = !organizandoMapa;
    document.getElementById('mesasMapa').classList.toggle('is-organizando', organizandoMapa);
    const botao = document.getElementById('btnOrganizarMapa');
    botao.setAttribute('aria-pressed', String(organizandoMapa));
    botao.textContent = organizandoMapa ? 'Concluir' : 'Organizar mapa';
    document.getElementById('btnDesfazerMapa').hidden = !organizandoMapa;
    renderizarMesasDesativadas();
    document.querySelectorAll('#mesasMapaMesas .mapa-mesa').forEach((pino) => {
        pino.setAttribute('aria-roledescription', organizandoMapa ? 'mesa móvel' : 'mesa');
    });
    if (!organizandoMapa) {
        fecharEditorMapa();
        historicoLayout.length = 0;
    }
    atualizarBotaoDesfazer();
    document.getElementById('mapaDica').textContent = organizandoMapa
        ? 'Arraste as mesas; elas se encaixam na grade. Toque numa mesa para mudar o formato. Setas do teclado movem a mesa selecionada.'
        : 'Em telas pequenas, arraste o mapa para o lado.';
}

function atualizarBotaoDesfazer() {
    const botao = document.getElementById('btnDesfazerMapa');
    if (botao) botao.disabled = historicoLayout.length === 0;
}

function layoutAtualDoCartao(cartao) {
    return {
        area: cartao.dataset.area,
        formato: cartao.dataset.formato,
        mapa_x: cartao.dataset.mapaX === '' ? null : Number(cartao.dataset.mapaX),
        mapa_y: cartao.dataset.mapaY === '' ? null : Number(cartao.dataset.mapaY)
    };
}

async function salvarLayoutMesa(mesaId, dados) {
    const message = document.getElementById('managerMessage');
    try {
        const response = await window.apiFetch(`${API_BASE_URL}/mesas/${Number(mesaId)}/layout`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(dados)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `Falha ao salvar (${response.status})`);
        return result;
    } catch (error) {
        message.textContent = `Não foi possível salvar a posição da mesa: ${error.message}`;
        message.hidden = false;
        await carregarMesas();
        return null;
    }
}

/** Salva uma mudança de layout, guarda o estado anterior para desfazer e redesenha. */
async function aplicarLayoutMesa(mesaId, dados, { registrarHistorico = true } = {}) {
    const cartao = cartaoDaMesa(mesaId);
    if (!cartao) return;
    const anterior = layoutAtualDoCartao(cartao);
    const salvo = await salvarLayoutMesa(mesaId, dados);
    if (!salvo) return;
    if (registrarHistorico) {
        historicoLayout.push({ mesaId: String(mesaId), anterior });
        if (historicoLayout.length > 30) historicoLayout.shift();
        atualizarBotaoDesfazer();
    }
    const areaMudou = salvo.area !== cartao.dataset.area;
    cartao.dataset.area = salvo.area;
    cartao.dataset.formato = salvo.formato;
    cartao.dataset.mapaX = salvo.mapa_x ?? '';
    cartao.dataset.mapaY = salvo.mapa_y ?? '';
    if (areaMudou) await carregarMesas();
    else renderizarMapaMesas();
}

async function desfazerLayoutMapa() {
    const ultimo = historicoLayout.pop();
    atualizarBotaoDesfazer();
    if (!ultimo) return;
    await aplicarLayoutMesa(ultimo.mesaId, ultimo.anterior, { registrarHistorico: false });
}

function abrirEditorMapa(mesaId) {
    mesaEditandoId = String(mesaId);
    posicionarEditorMapa();
    document.querySelector('#mapaEditor [aria-pressed="true"]')?.focus({ preventScroll: true });
}

function fecharEditorMapa() {
    mesaEditandoId = null;
    const editor = document.getElementById('mapaEditor');
    if (editor) editor.hidden = true;
    document.querySelectorAll('#mesasMapaMesas .mapa-mesa.is-editando').forEach((p) => p.classList.remove('is-editando'));
}

/** Mostra o editor ao lado do pino da mesa em edição (chamado também após redesenhar o mapa). */
function posicionarEditorMapa() {
    const editor = document.getElementById('mapaEditor');
    if (!editor) return;
    const pino = mesaEditandoId ? pinoDaMesa(mesaEditandoId) : null;
    const cartao = mesaEditandoId ? cartaoDaMesa(mesaEditandoId) : null;
    if (!organizandoMapa || !pino || !cartao) {
        editor.hidden = true;
        return;
    }
    pino.classList.add('is-editando');
    editor.querySelector('.mapa-editor-titulo').textContent = `Mesa ${cartao.dataset.numero}`;
    editor.querySelectorAll('[data-action="mapa-formato"]').forEach((botao) => {
        botao.setAttribute('aria-pressed', String(botao.dataset.formato === cartao.dataset.formato));
    });
    editor.querySelector('[data-action="mapa-posicao-auto"]').disabled = cartao.dataset.mapaX === '';
    const livre = cartao.dataset.estadoVisual === 'livre';
    const desativar = editor.querySelector('[data-action="mapa-desativar"]');
    desativar.disabled = !livre;
    desativar.title = livre ? '' : 'Feche a conta da mesa antes de desativá-la';
    editor.hidden = false;
    // Posição em px dentro da planta, que corta o que passa da borda (overflow: hidden):
    // abre acima da mesa se couber, senão abaixo, senão do lado com mais espaço,
    // sempre dentro da planta (no celular a planta tem ~420px de altura).
    const mapa = document.getElementById('mesasMapa').getBoundingClientRect();
    const margem = 6;
    const distancia = pino.offsetHeight / 2 + 10;
    const centroY = (parseFloat(pino.style.top) / 100) * mapa.height;
    const centroX = (parseFloat(pino.style.left) / 100) * mapa.width;
    editor.style.maxHeight = `${Math.max(120, mapa.height - margem * 2)}px`;
    const alturaEditor = editor.offsetHeight;
    const espacoAcima = centroY - distancia - margem;
    const espacoAbaixo = mapa.height - centroY - distancia - margem;
    let topo;
    if (alturaEditor <= espacoAcima) topo = centroY - distancia - alturaEditor;
    else if (alturaEditor <= espacoAbaixo) topo = centroY + distancia;
    else topo = espacoAcima > espacoAbaixo ? centroY - distancia - alturaEditor : centroY + distancia;
    topo = Math.min(mapa.height - alturaEditor - margem, Math.max(margem, topo));
    const meiaLargura = editor.offsetWidth / 2;
    const esquerda = Math.min(mapa.width - meiaLargura - margem, Math.max(meiaLargura + margem, centroX));
    editor.style.top = `${topo}px`;
    editor.style.left = `${esquerda}px`;
}

function trocarFormatoMesaEditando(formato) {
    if (!mesaEditandoId || !ROTULO_FORMATO[formato]) return;
    const cartao = cartaoDaMesa(mesaEditandoId);
    if (!cartao || cartao.dataset.formato === formato) return;
    aplicarLayoutMesa(mesaEditandoId, { formato });
}

function voltarPosicaoAutomatica() {
    if (!mesaEditandoId) return;
    aplicarLayoutMesa(mesaEditandoId, { mapa_x: null, mapa_y: null });
}

/** Setas movem a mesa focada um passo da grade (Shift: 4 passos). Salva após uma pausa. */
function moverMesaPeloTeclado(event) {
    if (!organizandoMapa) return;
    const pino = event.currentTarget;
    if (event.key === 'Escape') {
        fecharEditorMapa();
        return;
    }
    const direcoes = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direcao = direcoes[event.key];
    if (!direcao) return;
    event.preventDefault();
    const passos = event.shiftKey ? 4 : 1;
    const atual = { x: parseFloat(pino.style.left), y: parseFloat(pino.style.top) };
    const ponto = encaixarNaGrade({ x: atual.x + direcao[0] * passos * PASSO_MAPA_X, y: atual.y + direcao[1] * passos * PASSO_MAPA_Y });
    pino.style.left = `${ponto.x}%`;
    pino.style.top = `${ponto.y}%`;
    pino.classList.toggle('is-colidindo', pinosEmConflito(pino, ponto).length > 0);
    if (mesaEditandoId === pino.dataset.mesaId) posicionarEditorMapa();
    arrastandoMesa = true; // segura redesenhos vindos do tempo real enquanto a mesa se move
    clearTimeout(salvamentoTecladoPendente);
    salvamentoTecladoPendente = setTimeout(() => {
        arrastandoMesa = false;
        pino.classList.remove('is-colidindo');
        soltarMesaNoPonto(pino, ponto).then(() => pinoDaMesa(pino.dataset.mesaId)?.focus({ preventScroll: true }));
    }, 450);
}

/** Decide onde a mesa fica (encaixe + sem sobreposição) e salva. */
async function soltarMesaNoPonto(pino, pontoBruto) {
    const cartao = cartaoDaMesa(pino.dataset.mesaId);
    if (!cartao) return;
    let ponto = encaixarNaGrade(pontoBruto);
    if (pinosEmConflito(pino, ponto).length > 0) {
        ponto = pontoLivreMaisProximo(pino, ponto);
        if (!ponto) {
            const message = document.getElementById('managerMessage');
            message.textContent = 'Não há espaço livre ali. A mesa voltou para onde estava.';
            message.hidden = false;
            setTimeout(() => { message.hidden = true; }, 3500);
            renderizarMapaMesas();
            return;
        }
    }
    const area = areaDoPonto(ponto.x, ponto.y);
    const dados = { mapa_x: Number(ponto.x.toFixed(2)), mapa_y: Number(ponto.y.toFixed(2)), area };
    // Ao levar uma mesa para a areia ela vira redonda (com guarda-sol); ao sair, volta a quadrada.
    if (area !== cartao.dataset.area) {
        if (area === 'areia' && cartao.dataset.formato === 'quadrada') dados.formato = 'redonda';
        if (area !== 'areia' && cartao.dataset.formato === 'redonda') dados.formato = 'quadrada';
    }
    const anteriorX = cartao.dataset.mapaX === '' ? null : Number(cartao.dataset.mapaX);
    const anteriorY = cartao.dataset.mapaY === '' ? null : Number(cartao.dataset.mapaY);
    if (dados.mapa_x === anteriorX && dados.mapa_y === anteriorY && area === cartao.dataset.area) {
        renderizarMapaMesas();
        return;
    }
    await aplicarLayoutMesa(pino.dataset.mesaId, dados);
}

function iniciarArrasteMesa(event) {
    if (!organizandoMapa || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const pino = event.currentTarget;
    const mapa = document.getElementById('mesasMapa');
    if (!cartaoDaMesa(pino.dataset.mesaId)) return;
    event.preventDefault();
    pino.setPointerCapture(event.pointerId);
    const caixaInicial = mapa.getBoundingClientRect();
    const inicio = { x: event.clientX, y: event.clientY };
    // Distância entre o dedo e o centro da mesa: a mesa não "pula" para baixo do dedo.
    const centroInicial = {
        x: caixaInicial.left + (parseFloat(pino.style.left) / 100) * caixaInicial.width,
        y: caixaInicial.top + (parseFloat(pino.style.top) / 100) * caixaInicial.height
    };
    const deslocamento = { x: event.clientX - centroInicial.x, y: event.clientY - centroInicial.y };
    let moveu = false;
    let ponto = null;
    arrastandoMesa = true;

    const mover = (ev) => {
        if (!moveu && Math.hypot(ev.clientX - inicio.x, ev.clientY - inicio.y) < 5) return;
        if (!moveu) {
            moveu = true;
            pino.classList.add('is-arrastando');
            fecharEditorMapa();
        }
        const caixa = mapa.getBoundingClientRect();
        const bruto = limitarAoMapa({
            x: ((ev.clientX - deslocamento.x - caixa.left) / caixa.width) * 100,
            y: ((ev.clientY - deslocamento.y - caixa.top) / caixa.height) * 100
        });
        ponto = encaixarNaGrade(bruto);
        pino.style.left = `${ponto.x}%`;
        pino.style.top = `${ponto.y}%`;
        pino.classList.toggle('is-colidindo', pinosEmConflito(pino, ponto).length > 0);
        marcarAreaAlvo(areaDoPonto(ponto.x, ponto.y));
    };

    let solto = false;
    const soltar = async () => {
        if (solto) return;
        solto = true;
        pino.removeEventListener('pointermove', mover);
        pino.removeEventListener('pointerup', soltar);
        pino.removeEventListener('pointercancel', soltar);
        pino.removeEventListener('lostpointercapture', soltar);
        pino.classList.remove('is-arrastando', 'is-colidindo');
        marcarAreaAlvo(null);
        arrastandoMesa = false;
        if (moveu && ponto) {
            await soltarMesaNoPonto(pino, ponto);
        } else if (mesaEditandoId === pino.dataset.mesaId) {
            fecharEditorMapa();
        } else {
            fecharEditorMapa();
            abrirEditorMapa(pino.dataset.mesaId);
        }
    };

    pino.addEventListener('pointermove', mover);
    pino.addEventListener('pointerup', soltar);
    pino.addEventListener('pointercancel', soltar);
    // Se a captura do ponteiro se perder (aba trocada, elemento escondido), encerra o arraste.
    pino.addEventListener('lostpointercapture', soltar);
}

// ----- Desativar / reativar mesa -----
let mesasDesativadas = [];

async function carregarMesasDesativadas() {
    try {
        const response = await window.apiFetch(`${API_BASE_URL}/mesas/desativadas`);
        if (!response.ok) return;
        mesasDesativadas = await response.json();
        renderizarMesasDesativadas();
        renderizarEstadoAreas();
    } catch {
        // Sem a lista, só não aparece a opção de reativar.
    }
}

function renderizarMesasDesativadas() {
    const caixa = document.getElementById('mapaDesativadas');
    if (!caixa) return;
    // As fechadas junto com a área voltam pelo botão "Reabrir área", não por aqui.
    const individuais = mesasDesativadas.filter((mesa) => !mesa.fechada_com_area);
    caixa.hidden = !organizandoMapa || individuais.length === 0;
    caixa.querySelector('.mapa-desativadas-lista').innerHTML = individuais.map((mesa) => `
        <span class="mapa-desativada">
            Mesa ${escaparHtml(String(mesa.numero))}
            <button type="button" data-action="reativar-mesa" data-id="${Number(mesa.id)}">Reativar</button>
        </span>`).join('');
}

function areasFechadas() {
    return new Set(mesasDesativadas.filter((mesa) => mesa.fechada_com_area).map((mesa) => mesa.area));
}

/** Marca as áreas fechadas no mapa e ajusta o texto do botão de cada área. */
function renderizarEstadoAreas() {
    const fechadas = areasFechadas();
    document.querySelectorAll('#mesasMapa .mapa-area[data-area]').forEach((elemento) => {
        const fechada = fechadas.has(elemento.dataset.area);
        elemento.classList.toggle('is-fechada', fechada);
        elemento.querySelector('.mapa-area-fechada').hidden = !fechada;
        const botao = elemento.querySelector('[data-action="alternar-area"]');
        botao.textContent = fechada ? 'Reabrir área' : 'Fechar área';
        botao.setAttribute('aria-label', `${fechada ? 'Reabrir' : 'Fechar'} ${AREAS_MESA[elemento.dataset.area]}`);
    });
}

async function alternarArea(area) {
    if (!AREAS_MESA[area]) return;
    const nome = AREAS_MESA[area];
    const reabrir = areasFechadas().has(area);
    if (!reabrir) {
        const quantidade = cartoesDeMesa().filter((cartao) => cartao.dataset.area === area).length;
        if (quantidade === 0) {
            alert(`Não há mesas ativas em ${nome}.`);
            return;
        }
        const texto = quantidade === 1 ? '1 mesa será desativada' : `${quantidade} mesas serão desativadas`;
        if (!confirm(`Fechar ${nome}?\n\n${texto} e sairá da tela do garçom. "Reabrir área" traz todas de volta no mesmo lugar.`)) return;
    }
    const message = document.getElementById('managerMessage');
    const response = await window.apiFetch(`${API_BASE_URL}/mesas/areas/${encodeURIComponent(area)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aberta: reabrir })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        message.textContent = result.error || `Não foi possível alterar a área (${response.status})`;
        message.hidden = false;
        return;
    }
    message.hidden = true;
    fecharEditorMapa();
    const idsFechados = new Set(cartoesDeMesa().filter((cartao) => cartao.dataset.area === area).map((cartao) => cartao.dataset.id));
    for (let i = historicoLayout.length - 1; i >= 0; i -= 1) {
        if (!reabrir && idsFechados.has(historicoLayout[i].mesaId)) historicoLayout.splice(i, 1);
    }
    atualizarBotaoDesfazer();
    if (!reabrir && mesaSelecionada && idsFechados.has(mesaSelecionada.dataset.id)) {
        mesaSelecionada = null;
        fecharPainel();
    }
    await carregarMesas();
}

async function alterarAtivacaoMesa(mesaId, ativa) {
    const message = document.getElementById('managerMessage');
    const response = await window.apiFetch(`${API_BASE_URL}/mesas/${Number(mesaId)}/ativa`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ativa })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        message.textContent = result.error || `Não foi possível alterar a mesa (${response.status})`;
        message.hidden = false;
        return false;
    }
    message.hidden = true;
    return true;
}

async function desativarMesaEditando() {
    if (!mesaEditandoId) return;
    const cartao = cartaoDaMesa(mesaEditandoId);
    if (!cartao) return;
    const numero = cartao.dataset.numero;
    if (!confirm(`Desativar a Mesa ${numero}?\n\nEla some da grade, do mapa e do garçom. O histórico continua guardado e você pode reativá-la depois.`)) return;
    const mesaId = mesaEditandoId;
    if (!(await alterarAtivacaoMesa(mesaId, false))) return;
    fecharEditorMapa();
    // Mudanças antigas dessa mesa não podem mais ser desfeitas.
    for (let i = historicoLayout.length - 1; i >= 0; i -= 1) {
        if (historicoLayout[i].mesaId === String(mesaId)) historicoLayout.splice(i, 1);
    }
    atualizarBotaoDesfazer();
    if (mesaSelecionada && mesaSelecionada.dataset.id === String(mesaId)) {
        mesaSelecionada = null;
        fecharPainel();
    }
    await carregarMesas();
}

async function reativarMesa(mesaId) {
    if (!(await alterarAtivacaoMesa(mesaId, true))) return;
    await carregarMesas();
}

// Toque fora de uma mesa ou do editor fecha o editor.
document.getElementById('mesasMapa')?.addEventListener('pointerdown', (event) => {
    if (!organizandoMapa || !mesaEditandoId) return;
    if (event.target.closest('.mapa-mesa, #mapaEditor')) return;
    fecharEditorMapa();
});

areaFiltroMesas = AREAS_MESA[lerPreferencia(CHAVE_AREA_MESAS)] ? lerPreferencia(CHAVE_AREA_MESAS) : 'todas';
mostrarVistaMesas(lerPreferencia(CHAVE_VISTA_MESAS) === 'mapa' ? 'mapa' : 'grade');
