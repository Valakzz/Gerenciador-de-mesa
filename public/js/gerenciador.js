const { API_BASE_URL, escapeHtml: escaparHtml, formatMoney } = window.AppUtils;

let contadorMesas = 0;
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
        if (mesas.length === 0) {
            contadorMesas = 0;
            await adicionarMesa();
        } else {
            renderizarGradeMesas(mesas);
            renderizarMapaMesas();
            contadorMesas = Math.max(...mesas.map(mesa => Number(mesa.numero) || 0));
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
            container.innerHTML = '<div class="empty">Verifique a conexão e o ADMIN_TOKEN e tente atualizar novamente.</div>';
        }
    }
}

// ===== FUNÇÃO PARA ADICIONAR MESA (SALVA NO BANCO) =====
async function adicionarMesa() {
    const numeroMesa = contadorMesas + 1;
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
        const mesaSalva = result;
        contadorMesas = Number(mesaSalva.numero);
        await carregarMesas();
    } catch (error) {
        alert('Erro ao criar mesa: ' + error.message);
    }
}

// ===== GRADE DE MESAS (agrupada por área) =====
const AREAS_MESA = { salao: 'Salão', varanda: 'Varanda', areia: 'Pé na areia' };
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
    return { livre: 'Livre', ocupada: 'Ocupada', inativa: 'Sem pedido 30+ min' }[estado] || 'Livre';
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
            return `
            <div class="pedido-item pedido-item-aberto">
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
                <button class="pedido-toggle" type="button" aria-label="Ocultar detalhes de ${escaparHtml(first.nome)}">⌃</button>
                <div class="pedido-unidades">${group.map((pedido) => `
                    <div class="pedido-unidade">
                        <label><input class="pedido-selecao" type="checkbox" data-pedido-selecao="${Number(pedido.pedido_id)}" ${pedidosDesmarcadosParaImpressao.has(Number(pedido.pedido_id)) ? '' : 'checked'} aria-label="Selecionar ${escaparHtml(pedido.nome)} no fechamento impresso"> ${Number(pedido.quantidade)}x neste lançamento</label>
                        ${pedido.observacao ? `<span>${escaparHtml(pedido.observacao)}</span>` : ''}
                        ${pedido.status !== 'cancelado' ? `<div class="pedido-remocoes"><button class="btn-remover-unidade" type="button" aria-label="Remover uma unidade" data-action="remover-unidade" data-id="${Number(pedido.pedido_id)}">Remover 1</button></div>` : ''}
                    </div>
                `).join('')}</div>
                ${pedidoPodeRemoverTodas(group) ? `<button class="btn-remover-item pedido-remover-todas" type="button" data-action="remover-grupo" data-ids="${group.map((pedido) => Number(pedido.pedido_id)).join(',')}">Remover todas</button>` : ''}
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
                <h3>📝 Pedidos</h3>
                ${section.pedidos?.length ? `<label class="selecionar-todos-itens"><input id="selecionarTodosPedidos" type="checkbox" ${pedidosDesmarcadosParaImpressao.size === 0 ? 'checked' : ''}> Selecionar todos</label>` : ''}
                ${listaPedidos}
            </div>

            <div class="painel-total">
                <span class="total-label">Total</span>
                <span class="total-valor">${formatMoney(total)}</span>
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
    const total = pedidos.reduce((sum, pedido) => idsSelecionados.has(Number(pedido.pedido_id))
        ? sum + pedido.preco * pedido.quantidade
        : sum, 0);
    const totalEl = painel.querySelector('.painel-total .total-valor');
    if (totalEl) totalEl.textContent = formatMoney(total);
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
    if (cardapioData.length === 0 || categoriasData.length === 0) {
        await carregarCardapio();
    } else {
        renderizarCardapio(filtroAtual);
    }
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
        renderizarCardapio('todos');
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
    return `
        <div class="cardapio-item">
            ${quantidadeAtual > 0 ? `<div class="item-badge">${quantidadeAtual}</div>` : ''}
            <div class="item-nome">${escaparHtml(item.nome)}</div>
            ${item.descricao ? `<div class="item-descricao">${escaparHtml(item.descricao)}</div>` : ''}
            <div class="item-preco">${formatMoney(item.preco)}</div>
            <button class="btn-adicionar-item" type="button" data-action="adicionar-item" data-id="${Number(item.id)}" ${envioPedidoPendente ? 'disabled' : ''}>➕ Adicionar</button>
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
            <label>Quantidade
                <input type="number" min="1" step="1" inputmode="numeric" value="${item.quantidade}" data-rascunho-campo="quantidade" data-index="${index}" ${bloqueado ? 'disabled' : ''}>
            </label>
            <label>Observação
                <textarea rows="2" maxlength="500" placeholder="Ex.: sem queijo" data-rascunho-campo="observacao" data-index="${index}" ${bloqueado ? 'disabled' : ''}>${escaparHtml(item.observacao)}</textarea>
            </label>
            <span class="rascunho-subtotal">${formatMoney(item.preco * item.quantidade)}</span>
        </div>
    `).join('');

    painel.innerHTML = `
        <section class="manager-order-draft" aria-labelledby="rascunho-titulo">
            <h2 id="rascunho-titulo">Pedido em montagem</h2>
            <p class="rascunho-mesa">${nomeMesa}</p>
            ${envioPedidoPendente ? '<p class="rascunho-aviso">Envio sem confirmação. Reenvie para confirmar sem duplicar o pedido.</p>' : ''}
            ${linhas || '<p class="rascunho-vazio">Selecione os produtos no cardápio para montar o pedido.</p>'}
            <div class="rascunho-total"><strong>Total:</strong><strong>${formatMoney(total)}</strong></div>
            <button type="button" class="rascunho-enviar" data-action="enviar-pedido" ${!itensPedidoEmMontagem.length ? 'disabled' : ''}>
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
            alert('Informe uma quantidade inteira maior que zero.');
            renderizarRascunhoPedido();
            return;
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

        await response.json();
        sessionStorage.removeItem(chaveEnvioPendente(mesaId));
        sessionStorage.removeItem(chaveRascunhoPedido(mesaId));
        itensPedidoEmMontagem = [];
        envioPedidoPendente = null;
        rascunhoMesaId = null;
        fecharCardapio();
        await carregarMesas();
        alert('Pedido enviado com sucesso!');
    } catch (error) {
        console.error('Erro ao enviar pedido montado:', error);
        renderizarRascunhoPedido();
        alert(`Erro ao enviar pedido: ${error.message}`);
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

    let total = 0;
    let pedidosHTML = '';
    const dataHora = new Date();
    const dataFormatada = dataHora.toLocaleDateString('pt-BR');
    const horaFormatada = dataHora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const numeroComanda = Math.floor(Math.random() * 1000).toString().padStart(4, '0');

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
    const janela = window.open('', '_blank', 'width=400,height=600,menubar=no,toolbar=no,location=no,status=no');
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

    for (const pedido of pedidosSelecionados) {
        const subtotal = pedido.preco * pedido.quantidade;
        total += subtotal;
        const nomeItem = pedido.nome.length > 28 ? pedido.nome.substring(0, 25) + '...' : pedido.nome;
        pedidosHTML += `
            <div class="item-linha">
                <span class="item-nome">${escaparHtml(nomeItem)}</span>
                <span class="item-qtd">${Number(pedido.quantidade)}x</span>
                <span class="item-preco">${subtotal.toFixed(2).replace('.', ',')}</span>
            </div>
        `;
    }

    const mesaNome = mesaSelecionada.querySelector('h2').textContent;
    const numeroMesa = mesaNome.replace(/\D/g, '');

    janela.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>NOTA FISCAL - ${escaparHtml(mesaNome)}</title>
            <link rel="stylesheet" href="${window.location.origin}/css/recibo.css">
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
                    <span><span class="label">Mesa:</span> ${escaparHtml(numeroMesa)}</span>
                    <span><span class="label">Comanda:</span> ${numeroComanda}</span>
                </div>
                <div class="info-nota">
                    <span><span class="label">Data:</span> ${dataFormatada}</span>
                    <span><span class="label">Hora:</span> ${horaFormatada}</span>
                </div>
                <div class="info-nota">
                    <span><span class="label">Atendente:</span> Admin</span>
                    <span><span class="label">N°:</span> ${new Date().getTime().toString().slice(-6)}</span>
                </div>
                <div class="itens-header">
                    <span>ITEM</span>
                    <span>QTD</span>
                    <span>R$</span>
                </div>
                ${pedidosHTML}
                <div class="totais">
                    <div class="linha-total">
                        <span class="label">Subtotal</span>
                        <span class="valor">${formatMoney(total)}</span>
                    </div>
                    <div class="linha-total">
                        <span class="label">Desconto</span>
                        <span class="valor">R$ 0,00</span>
                    </div>
                    <div class="linha-total total-geral">
                        <span class="label">TOTAL</span>
                        <span class="valor">${formatMoney(total)}</span>
                    </div>
                </div>
                <div class="pagamento">
                    <div class="linha-pag cabecalho-pagamento">
                        <span>Forma de Pagamento</span>
                        <span>Valor</span>
                    </div>
                    <div class="linha-pag dinheiro">
                        <span>Dinheiro</span>
                        <span>${formatMoney(total)}</span>
                    </div>
                    <div class="linha-pag troco">
                        <span>Troco</span>
                        <span>R$ 0,00</span>
                    </div>
                </div>
                <div class="codigo-barras">
                    ||||||||||||||||||||||||||||||||||||||||
                    <span class="numero">${new Date().getTime().toString().slice(-8)}</span>
                </div>
                <div class="footer">
                    <div class="agradecimento">🙏 OBRIGADO!</div>
                    <div>Volte sempre!</div>
                    <div class="obs">* Produtos sujeitos a disponibilidade</div>
                    <div class="obs">** Cupom não fiscal</div>
                    <div class="receipt-timestamp">
                        ${dataFormatada} ${horaFormatada} - #${numeroComanda}
                    </div>
                </div>
                <div class="corte">
                    - - - - - - - - - - - - - - - - - - - - - - - -
                    <br>CORTE AQUI
                </div>
            </div>
            <div class="no-print">
                <button class="receipt-button receipt-button-print" type="button">
                    🖨️ IMPRIMIR
                </button>
                <br>
                <button class="receipt-button receipt-button-close" type="button">
                    Fechar
                </button>
            </div>
        </body>
        </html>
    `);

    janela.document.close();

    // A janela herda a CSP desta página (sem scripts inline): os botões e a
    // impressão automática são ligados a partir daqui.
    janela.document.querySelector('.receipt-button-print')?.addEventListener('click', () => janela.print());
    janela.document.querySelector('.receipt-button-close')?.addEventListener('click', () => janela.close());
    const imprimirAposCarregar = () => setTimeout(() => janela.print(), 800);
    if (janela.document.readyState === 'complete') imprimirAposCarregar();
    else janela.addEventListener('load', imprimirAposCarregar, { once: true });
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
        case 'enviar-pedido': enviarPedidoMontado(); break;
        case 'remover-unidade': removerItemDireto(Number(alvo.dataset.id), 1); break;
        case 'remover-grupo': removerGrupoPedidoDireto(...alvo.dataset.ids.split(',').map(Number)); break;
        case 'fechar-painel': fecharPainel(); break;
        case 'abrir-cardapio': abrirCardapio(); break;
        case 'imprimir-conta': imprimirConta(); break;
        case 'fechar-conta': fecharConta(); break;
        case 'voltar-mesa': if (mesaSelecionada) abrirMesa(mesaSelecionada); break;
        case 'trocar-vista': mostrarVistaMesas(alvo.dataset.vista); break;
        case 'filtrar-area': filtrarAreaMesas(alvo.dataset.area); break;
        case 'organizar-mapa': alternarOrganizarMapa(); break;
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
    salao: { x0: 3, x1: 47, y0: 9, y1: 46 },
    varanda: { x0: 51, x1: 97, y0: 9, y1: 36 },
    areia: { x0: 1, x1: 99, y0: 60, y1: 82 }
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
function areaDoPonto(x, y) {
    if (y >= 49) return 'areia';
    return x < 49 ? 'salao' : 'varanda';
}

/** Posição de cada mesa: a salva no banco ou uma vaga automática dentro da área. */
function calcularPosicoesMapa(cartoes) {
    const posicoes = new Map();
    for (const area of Object.keys(AREAS_MESA)) {
        const semPosicao = cartoes.filter((c) => c.dataset.area === area && c.dataset.mapaX === '');
        const limite = LIMITES_AREA_MAPA[area];
        const largura = limite.x1 - limite.x0;
        const altura = limite.y1 - limite.y0;
        // A planta é mais larga que alta (16:10.5): corrige a proporção ao escolher colunas.
        const proporcao = (largura * 16) / (altura * 10.5);
        const colunas = Math.max(1, Math.min(semPosicao.length, Math.round(Math.sqrt(semPosicao.length * proporcao))));
        const linhas = Math.max(1, Math.ceil(semPosicao.length / colunas));
        semPosicao.forEach((cartao, indice) => {
            const coluna = indice % colunas;
            const linha = Math.floor(indice / colunas);
            // Cada mesa fica no centro da sua célula; linhas alternadas na areia ficam desencontradas.
            const deslocamento = area === 'areia' && linha % 2 ? 0.5 : 0;
            posicoes.set(cartao.dataset.id, {
                x: limite.x0 + (largura * Math.min(coluna + 0.5 + deslocamento, colunas)) / (colunas + (area === 'areia' && linhas > 1 ? 0.5 : 0)),
                y: limite.y0 + (altura * (linha + 0.5)) / linhas
            });
        });
    }
    for (const cartao of cartoes) {
        if (cartao.dataset.mapaX !== '') {
            posicoes.set(cartao.dataset.id, { x: Number(cartao.dataset.mapaX), y: Number(cartao.dataset.mapaY) });
        }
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
}

function alternarOrganizarMapa() {
    organizandoMapa = !organizandoMapa;
    document.getElementById('mesasMapa').classList.toggle('is-organizando', organizandoMapa);
    const botao = document.getElementById('btnOrganizarMapa');
    botao.setAttribute('aria-pressed', String(organizandoMapa));
    botao.textContent = organizandoMapa ? 'Concluir' : 'Organizar mapa';
    document.getElementById('mapaDica').textContent = organizandoMapa
        ? 'Arraste as mesas para o lugar certo. Toque numa mesa para trocar o formato.'
        : 'Em telas pequenas, arraste o mapa para o lado.';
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

const PROXIMO_FORMATO = { quadrada: 'redonda', redonda: 'retangular', retangular: 'quadrada' };

function iniciarArrasteMesa(event) {
    if (!organizandoMapa || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const pino = event.currentTarget;
    const mapa = document.getElementById('mesasMapa');
    const cartao = document.querySelector(`#mesas [data-id="${pino.dataset.mesaId}"]`);
    if (!cartao) return;
    event.preventDefault();
    pino.setPointerCapture(event.pointerId);
    const inicio = { x: event.clientX, y: event.clientY };
    let moveu = false;
    let ponto = null;
    arrastandoMesa = true;

    const mover = (ev) => {
        if (!moveu && Math.hypot(ev.clientX - inicio.x, ev.clientY - inicio.y) < 5) return;
        moveu = true;
        pino.classList.add('is-arrastando');
        const caixa = mapa.getBoundingClientRect();
        ponto = {
            x: Math.min(96, Math.max(4, ((ev.clientX - caixa.left) / caixa.width) * 100)),
            y: Math.min(80, Math.max(8, ((ev.clientY - caixa.top) / caixa.height) * 100))
        };
        pino.style.left = `${ponto.x}%`;
        pino.style.top = `${ponto.y}%`;
    };

    const soltar = async () => {
        pino.removeEventListener('pointermove', mover);
        pino.removeEventListener('pointerup', soltar);
        pino.removeEventListener('pointercancel', soltar);
        pino.classList.remove('is-arrastando');
        arrastandoMesa = false;
        let dados;
        if (moveu && ponto) {
            const area = areaDoPonto(ponto.x, ponto.y);
            dados = { mapa_x: Number(ponto.x.toFixed(2)), mapa_y: Number(ponto.y.toFixed(2)), area };
            // Ao levar uma mesa para a areia ela vira redonda (com guarda-sol); ao sair, volta a quadrada.
            if (area !== cartao.dataset.area) {
                if (area === 'areia' && cartao.dataset.formato === 'quadrada') dados.formato = 'redonda';
                if (area !== 'areia' && cartao.dataset.formato === 'redonda') dados.formato = 'quadrada';
            }
        } else {
            dados = { formato: PROXIMO_FORMATO[cartao.dataset.formato] || 'quadrada' };
        }
        const salvo = await salvarLayoutMesa(cartao.dataset.id, dados);
        if (!salvo) return;
        const areaMudou = salvo.area !== cartao.dataset.area;
        cartao.dataset.area = salvo.area;
        cartao.dataset.formato = salvo.formato;
        cartao.dataset.mapaX = salvo.mapa_x ?? '';
        cartao.dataset.mapaY = salvo.mapa_y ?? '';
        if (areaMudou) await carregarMesas();
        else renderizarMapaMesas();
    };

    pino.addEventListener('pointermove', mover);
    pino.addEventListener('pointerup', soltar);
    pino.addEventListener('pointercancel', soltar);
}

areaFiltroMesas = AREAS_MESA[lerPreferencia(CHAVE_AREA_MESAS)] ? lerPreferencia(CHAVE_AREA_MESAS) : 'todas';
mostrarVistaMesas(lerPreferencia(CHAVE_VISTA_MESAS) === 'mapa' ? 'mapa' : 'grade');
