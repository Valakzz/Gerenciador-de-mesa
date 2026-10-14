const API_BASE_URL = window.location.origin;

let contadorMesas = 0;
let mesaSelecionada = null;
let cardapioData = [];
let categoriasData = [];
let mesaAtualParaPedido = null;
let filtroAtual = 'todos';
let itensPedidoEmMontagem = [];
let envioPedidoPendente = null;
let rascunhoMesaId = null;

function escaparHtml(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caractere => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[caractere]);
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

setInterval(async () => {
    if (atualizacaoGerenciadorEmAndamento) return;
    atualizacaoGerenciadorEmAndamento = true;
    try {
        await carregarMesas();
    } finally {
        atualizacaoGerenciadorEmAndamento = false;
    }
}, 5000);

// ===== FUNÇÃO PARA CARREGAR MESAS DO BANCO =====
async function carregarMesas() {
    const container = document.getElementById('mesas');
    const message = document.getElementById('managerMessage');
    try {
        const selectedMesaId = mesaSelecionada ? Number(mesaSelecionada.dataset.id) : null;
        const isMenuOpen = !document.getElementById('cardapioContainer').hidden;
        const isCheckoutOpen = Boolean(document.querySelector('.manager-checkout'));
        const response = await apiFetch(`${API_BASE_URL}/mesas`);
        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(errorData.error || `Falha ao carregar mesas (${response.status})`);
        }
        const mesas = await response.json();
        message.hidden = true;
        message.textContent = '';
        container.innerHTML = '';
        if (mesas.length === 0) {
            contadorMesas = 0;
            await adicionarMesa();
        } else {
            mesas.forEach(mesa => criarMesaHTML(mesa));
            contadorMesas = Math.max(...mesas.map(mesa => Number(mesa.numero) || 0));
            if (selectedMesaId !== null) {
                mesaSelecionada = document.querySelector(`#mesas [data-id="${selectedMesaId}"]`);
                if (isMenuOpen) mesaAtualParaPedido = mesaSelecionada;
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
        const response = await apiFetch(`${API_BASE_URL}/mesas`, {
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
        criarMesaHTML(mesaSalva);
    } catch (error) {
        alert('Erro ao criar mesa: ' + error.message);
    }
}

// ===== FUNÇÃO PARA CRIAR MESA NO HTML =====
function criarMesaHTML(mesa) {
    const container = document.getElementById('mesas');
    const novaMesa = document.createElement('section');
    novaMesa.className = 'mesa-card';
    novaMesa.dataset.id = mesa.id;
    novaMesa.dataset.numero = mesa.numero;
    novaMesa.pedidos = [];
    novaMesa.innerHTML = `
        <div class="mesa-header">
            <h2>Mesa ${mesa.numero}</h2>
            <span class="mesa-status ${mesa.status || 'livre'}">● ${mesa.status === 'ocupada' ? 'Ocupada' : 'Livre'}</span>
        </div>
        <div class="mesa-info">
            <span>0 itens</span>
            <span>R$ 0,00</span>
        </div>
    `;
    novaMesa.onclick = function () {
        abrirMesa(this);
    };
    container.appendChild(novaMesa);
}

// ===== FUNÇÃO PARA ABRIR MESA (CARREGA PEDIDOS) =====
async function abrirMesa(section) {
    mesaSelecionada = section;

    // Carrega os pedidos do banco
    try {
        const mesaId = parseInt(section.dataset.id);
        if (mesaId && !isNaN(mesaId)) {
            const response = await apiFetch(`${API_BASE_URL}/pedidos/${mesaId}`);
            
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

    // ===== RENDERIZA O PAINEL =====
    const painel = document.getElementById('painel');
    const total = section.pedidos?.reduce((acc, p) => acc + (p.preco * p.quantidade), 0) || 0;
    const qtdItens = section.pedidos?.length || 0;
    const status = qtdItens > 0 ? 'ocupada' : 'livre';
    const statusLabel = qtdItens > 0 ? '🟠 Ocupada' : '🟢 Livre';

    
    let listaPedidos = '';
    if (section.pedidos && section.pedidos.length > 0) {
        listaPedidos = section.pedidos.map(pedido => `
            <div class="pedido-item">
                <div class="pedido-info">
                    <span class="pedido-nome">${pedido.nome}</span>
                    <span class="pedido-qtd">${pedido.quantidade}x</span>
                </div>
                <div class="pedido-direita">
                    <span class="pedido-preco">R$ ${(pedido.preco * pedido.quantidade).toFixed(2)}</span>
                    ${pedido.status !== 'cancelado' ? `<button class="btn-remover-item" onclick="removerItemDireto(${pedido.pedido_id})" title="Remover item">✕</button>` : ''}
                </div>
            </div>
        `).join('');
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
                    <h2>${section.querySelector('h2').textContent}</h2>
                    <div class="painel-status">
                        <span class="status-item">Status: <span class="status-${status}">${statusLabel}</span></span>
                        <span class="status-item">Itens: <strong>${qtdItens}</strong></span>
                    </div>
                </div>
                <button class="btn-fechar-painel" onclick="fecharPainel()">✕</button>
            </div>

            <div class="lista-pedidos">
                <h3>📝 Pedidos</h3>
                ${listaPedidos}
            </div>

            <div class="painel-total">
                <span class="total-label">Total</span>
                <span class="total-valor">R$ ${total.toFixed(2)}</span>
            </div>

            <div class="painel-acoes">
                <button class="btn-acao btn-cardapio" onclick="abrirCardapio()">
                    📋 Cardápio
                </button>
                <button class="btn-acao btn-imprimir" onclick="imprimirConta()">
                    🖨️ Imprimir
                </button>
                <button class="btn-acao btn-fechar" onclick="fecharConta()">
                    💰 Fechar
                </button>
            </div>
        </div>
    `;

    atualizarStatusMesa(section);
}

// ===== ATUALIZAR STATUS VISUAL DA MESA =====
function atualizarStatusMesa(section) {
    if (!section) return;
    const statusEl = section.querySelector('.mesa-status');
    const infoEl = section.querySelector('.mesa-info');
    const qtd = section.pedidos?.length || 0;
    const total = section.pedidos?.reduce((acc, p) => acc + (p.preco * p.quantidade), 0) || 0;
    if (statusEl) {
        if (qtd > 0) {
            statusEl.textContent = '● Ocupada';
            statusEl.className = 'mesa-status ocupada';
        } else {
            statusEl.textContent = '● Livre';
            statusEl.className = 'mesa-status livre';
        }
    }
    if (infoEl) {
        infoEl.innerHTML = `<span>${qtd} itens</span><span>R$ ${total.toFixed(2)}</span>`;
    }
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
            apiFetch(`${API_BASE_URL}/food`),
            apiFetch(`${API_BASE_URL}/categorias`)
        ]);
        if (!comidasRes.ok || !categoriasRes.ok) throw new Error('Erro ao carregar dados');
        cardapioData = await comidasRes.json();
        categoriasData = await categoriasRes.json();
        renderizarFiltros();
        renderizarCardapio('todos');
    } catch (error) {
        container.innerHTML = `<div class="loading error">❌ ${error.message}</div>`;
    }
}

function renderizarFiltros() {
    const container = document.getElementById('filtroCategorias');
    let html = `<button class="filtro-btn ativo" data-categoria="todos" onclick="filtrarCardapio('todos')">📋 Todos</button>`;
    categoriasData.forEach(cat => {
        html += `<button class="filtro-btn" data-categoria="${cat.id}" onclick="filtrarCardapio(${Number(cat.id)})">${escaparHtml(cat.icone || '📌')} ${escaparHtml(cat.nome)}</button>`;
    });
    container.innerHTML = html;
}

function filtrarCardapio(categoriaId) {
    filtroAtual = categoriaId;
    document.querySelectorAll('.filtro-btn').forEach(btn => {
        btn.classList.remove('ativo');
        if (btn.getAttribute('data-categoria') == categoriaId) btn.classList.add('ativo');
    });
    renderizarCardapio(categoriaId);
}

function renderizarCardapio(categoriaId) {
    const container = document.getElementById('listaCardapio');
    let itensFiltrados = cardapioData;
    if (categoriaId !== 'todos') {
        itensFiltrados = cardapioData.filter(item => item.categoria_id == categoriaId);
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
            <div class="item-preco">R$ ${parseFloat(item.preco).toFixed(2)}</div>
            <button class="btn-adicionar-item" onclick="adicionarItemMesa(${Number(item.id)}, this)" ${envioPedidoPendente ? 'disabled' : ''}>➕ Adicionar</button>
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

    itensPedidoEmMontagem.push({
        comida_id: Number(item.id),
        nome: item.nome,
        preco: Number(item.preco),
        quantidade: 1,
        observacao: ''
    });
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
                <button type="button" class="rascunho-remover" onclick="removerItemRascunho(${index})" aria-label="Remover ${escaparHtml(item.nome)}" ${bloqueado ? 'disabled' : ''}>×</button>
            </div>
            <label>Quantidade
                <input type="number" min="1" step="1" inputmode="numeric" value="${item.quantidade}" onchange="atualizarItemRascunho(${index}, 'quantidade', this.value)" ${bloqueado ? 'disabled' : ''}>
            </label>
            <label>Observação
                <textarea rows="2" maxlength="500" placeholder="Ex.: sem queijo" onchange="atualizarItemRascunho(${index}, 'observacao', this.value)" ${bloqueado ? 'disabled' : ''}>${escaparHtml(item.observacao)}</textarea>
            </label>
            <span class="rascunho-subtotal">R$ ${(item.preco * item.quantidade).toFixed(2)}</span>
        </div>
    `).join('');

    painel.innerHTML = `
        <section class="manager-order-draft" aria-labelledby="rascunho-titulo">
            <h2 id="rascunho-titulo">Pedido em montagem</h2>
            <p class="rascunho-mesa">${nomeMesa}</p>
            ${envioPedidoPendente ? '<p class="rascunho-aviso">Envio sem confirmação. Reenvie para confirmar sem duplicar o pedido.</p>' : ''}
            ${linhas || '<p class="rascunho-vazio">Selecione os produtos no cardápio para montar o pedido.</p>'}
            <div class="rascunho-total"><strong>Total:</strong><strong>R$ ${total.toFixed(2)}</strong></div>
            <button type="button" class="rascunho-enviar" onclick="enviarPedidoMontado()" ${!itensPedidoEmMontagem.length ? 'disabled' : ''}>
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
        const response = await apiFetch(`${API_BASE_URL}/pedidos`, {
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
async function removerItemDireto(id) {
    if (!mesaSelecionada) return;

    const index = mesaSelecionada.pedidos.findIndex(p => Number(p.pedido_id) === Number(id));
    if (index === -1) return;

    const pedido = mesaSelecionada.pedidos[index];
    const novaQuantidade = pedido.quantidade - 1;

    try {
        if (novaQuantidade > 0 && pedido.status === 'pendente') {
            const response = await apiFetch(`${API_BASE_URL}/pedidos/${pedido.pedido_id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ quantidade: novaQuantidade })
            });
            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error || `Erro ao atualizar pedido (${response.status})`);
            }
            pedido.quantidade = novaQuantidade;
        } else {
            const response = await apiFetch(`${API_BASE_URL}/pedidos/${pedido.pedido_id}`, {
                method: 'DELETE'
            });
            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error || `Erro ao remover pedido (${response.status})`);
            }
            mesaSelecionada.pedidos.splice(index, 1);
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
}

// ===== IMPRIMIR CONTA (MANTIDO COMO ESTAVA) =====
function imprimirConta() {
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

    for (const pedido of mesaSelecionada.pedidos) {
        const subtotal = pedido.preco * pedido.quantidade;
        total += subtotal;
        const nomeItem = pedido.nome.length > 28 ? pedido.nome.substring(0, 25) + '...' : pedido.nome;
        pedidosHTML += `
            <div class="item-linha">
                <span class="item-nome">${nomeItem}</span>
                <span class="item-qtd">${pedido.quantidade}x</span>
                <span class="item-preco">${subtotal.toFixed(2)}</span>
            </div>
        `;
    }

    const mesaNome = mesaSelecionada.querySelector('h2').textContent;
    const numeroMesa = mesaNome.replace(/\D/g, '');

    const janela = window.open('', '_blank', 'width=400,height=600,menubar=no,toolbar=no,location=no,status=no');

    janela.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>NOTA FISCAL - ${mesaNome}</title>
            <link rel="stylesheet" href="${API_BASE_URL}/css/recibo.css">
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
                    <span><span class="label">Mesa:</span> ${numeroMesa}</span>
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
                        <span class="valor">R$ ${total.toFixed(2)}</span>
                    </div>
                    <div class="linha-total">
                        <span class="label">Desconto</span>
                        <span class="valor">R$ 0,00</span>
                    </div>
                    <div class="linha-total total-geral">
                        <span class="label">TOTAL</span>
                        <span class="valor">R$ ${total.toFixed(2)}</span>
                    </div>
                </div>
                <div class="pagamento">
                    <div class="linha-pag cabecalho-pagamento">
                        <span>Forma de Pagamento</span>
                        <span>Valor</span>
                    </div>
                    <div class="linha-pag dinheiro">
                        <span>Dinheiro</span>
                        <span>R$ ${total.toFixed(2)}</span>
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
                <button class="receipt-button receipt-button-print" onclick="window.print()">
                    🖨️ IMPRIMIR
                </button>
                <br>
                <button class="receipt-button receipt-button-close" onclick="window.close()">
                    Fechar
                </button>
            </div>
            <script>
                window.onload = function() {
                    setTimeout(function() {
                        window.print();
                    }, 800);
                };
            </script>
        </body>
        </html>
    `);

    janela.document.close();
}