// Cliente HTTP das telas internas.
//
// A autenticação é feita por cookies HttpOnly que o servidor grava no login
// (JWT de curta duração + refresh token). Esta página nunca vê nem guarda tokens:
// o navegador envia os cookies sozinho. Quando o JWT vence, a API responde 401;
// aqui pedimos um novo em /api/auth/refresh e repetimos a chamada uma vez.
// Se a sessão inteira acabou, voltamos para a tela de login.
(function () {
  const IDEMPOTENT_POSTS = new Set(['/api/pedidos', '/api/pedidos/fechar']);
  const ROLE_LABELS = { garcom: 'Garçom', cozinha: 'Cozinha', admin: 'Administrador' };
  let refreshRequest = null;
  let currentUserRequest = null;

  function createRequestId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function goToLogin() {
    const next = window.location.pathname + window.location.search;
    window.location.assign(`/login?next=${encodeURIComponent(next)}`);
  }

  /** Renova o JWT. Chamadas simultâneas compartilham a mesma renovação. */
  function refreshSession() {
    refreshRequest ||= window.fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
      .then((response) => response.ok)
      .catch(() => false)
      .finally(() => { refreshRequest = null; });
    return refreshRequest;
  }

  async function apiFetch(url, options = {}) {
    const headers = new Headers(options.headers || {});
    const method = String(options.method || 'GET').toUpperCase();
    const pathname = new URL(url, window.location.origin).pathname;
    if (method === 'POST' && IDEMPOTENT_POSTS.has(pathname) && !headers.has('Idempotency-Key')) {
      headers.set('Idempotency-Key', createRequestId());
    }
    const send = () => window.fetch(url, { ...options, headers, credentials: 'same-origin' });

    let response = await send();
    if (response.status === 401 && !pathname.startsWith('/api/auth/')) {
      if (await refreshSession()) {
        response = await send();
      }
      if (response.status === 401) goToLogin();
    }
    return response;
  }

  /** Usuário logado ({ id, usuario, nome, perfil, inicio }), buscado uma vez por página. */
  function getCurrentUser() {
    currentUserRequest ||= apiFetch('/api/auth/me')
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => body?.usuario || null)
      .catch(() => null);
    return currentUserRequest;
  }

  async function logout() {
    try {
      await window.fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      window.location.assign('/login');
    }
  }

  /** Preenche o menu do usuário (`[data-user-menu]`) presente no cabeçalho das telas. */
  async function renderUserMenu() {
    const containers = document.querySelectorAll('[data-user-menu]');
    if (!containers.length) return;
    const user = await getCurrentUser();
    if (!user) return;
    for (const container of containers) {
      container.replaceChildren();
      const info = document.createElement('span');
      info.className = 'user-menu-info';
      const name = document.createElement('strong');
      name.textContent = user.nome;
      const role = document.createElement('small');
      role.textContent = ROLE_LABELS[user.perfil] || user.perfil;
      info.append(name, role);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'user-menu-logout';
      button.textContent = 'Sair';
      button.addEventListener('click', () => {
        if (window.confirm('Deseja sair do sistema?')) logout();
      });
      container.append(info, button);
    }
  }

  window.createRequestId = createRequestId;
  window.apiFetch = apiFetch;
  window.getCurrentUser = getCurrentUser;
  window.logout = logout;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderUserMenu);
  else renderUserMenu();
})();
