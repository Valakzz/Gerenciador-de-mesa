// Autenticação das telas: pede o token (e, no atendimento, o apelido do garçom)
// numa tela de login, guarda-os na sessão daquela rota e os envia em cada chamada à API.
(function () {
  const route = window.location.pathname;
  const tokenStorageKey = `restaurantAccessToken:v2:${route}`;
  const waiterNicknameKey = 'restaurantWaiterNickname';
  const isWaiterRoute = route === '/garcom';
  const isAdminRoute = ['/gerenciador', '/caixa', '/estoque'].includes(route);
  const IDEMPOTENT_POSTS = new Set(['/api/pedidos', '/api/pedidos/fechar']);
  // Token de administrador já validado nesta aba: reaproveitado nas outras telas
  // administrativas e na cozinha, para o admin não digitar o token a cada tela.
  const adminTokenKey = 'restaurantAccessToken:v2:admin';
  const acceptsAdminToken = isAdminRoute || route === '/cozinha';
  let credentialsRequest = null;

  if (acceptsAdminToken && !sessionStorage.getItem(tokenStorageKey) && sessionStorage.getItem(adminTokenKey)) {
    sessionStorage.setItem(tokenStorageKey, sessionStorage.getItem(adminTokenKey));
  }

  function createRequestId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = new Uint8Array(16);
    if (crypto.getRandomValues) crypto.getRandomValues(bytes);
    else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function authorizationOptions(options, token) {
    const headers = new Headers(options.headers || {});
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return { ...options, headers };
  }

  function syncNicknameField(nickname) {
    const input = document.getElementById('waiterNickname');
    if (input) input.value = nickname || '';
  }

  /** Tela de login padrão (substituível em `window.showLoginDialog`, p. ex. nos testes). */
  function showDomLoginDialog({ title, message, needsToken, needsNickname, nickname }) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'login-overlay';
      overlay.innerHTML = `
        <form class="login-card" novalidate>
          <h2 class="login-title"></h2>
          <p class="login-message"></p>
          ${needsToken ? `<label class="login-field">Token de acesso
            <input name="token" type="password" autocomplete="current-password" required>
          </label>` : ''}
          ${needsNickname ? `<label class="login-field">Seu apelido
            <input name="nickname" type="text" maxlength="80" autocomplete="nickname" required>
          </label>` : ''}
          <p class="login-error" hidden></p>
          <button class="login-submit" type="submit">Entrar</button>
        </form>`;
      overlay.querySelector('.login-title').textContent = title;
      overlay.querySelector('.login-message').textContent = message;
      const form = overlay.querySelector('form');
      if (form.elements.nickname) form.elements.nickname.value = nickname || '';
      const error = overlay.querySelector('.login-error');
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const token = form.elements.token?.value.trim() || null;
        const nick = form.elements.nickname?.value.trim() || null;
        if ((needsToken && !token) || (needsNickname && !nick)) {
          error.textContent = needsNickname && !nick ? 'Informe seu apelido para continuar.' : 'Informe o token de acesso.';
          error.hidden = false;
          return;
        }
        overlay.remove();
        resolve({ token, nickname: nick });
      });
      document.body.appendChild(overlay);
      (form.elements.token || form.elements.nickname)?.focus();
    });
  }

  /** Pede as credenciais que faltam. Chamadas simultâneas compartilham a mesma tela. */
  function requestCredentials(reason) {
    if (credentialsRequest) return credentialsRequest;
    const storedNickname = sessionStorage.getItem(waiterNicknameKey);
    const needsToken = !sessionStorage.getItem(tokenStorageKey);
    const needsNickname = isWaiterRoute && !storedNickname;
    if (!needsToken && !needsNickname) return Promise.resolve();
    const showDialog = window.showLoginDialog || showDomLoginDialog;
    credentialsRequest = Promise.resolve(showDialog({
      title: isAdminRoute ? 'Acesso administrativo' : 'Entrar',
      message: reason || (isAdminRoute
        ? 'Informe o ADMIN_TOKEN para acessar esta tela.'
        : 'Informe o token de acesso da sua função.'),
      needsToken,
      needsNickname,
      nickname: storedNickname
    })).then((result) => {
      if (result?.token) sessionStorage.setItem(tokenStorageKey, result.token);
      if (isWaiterRoute && result?.nickname) {
        sessionStorage.setItem(waiterNicknameKey, result.nickname);
        syncNicknameField(result.nickname);
      }
    }).finally(() => { credentialsRequest = null; });
    return credentialsRequest;
  }

  window.createRequestId = createRequestId;
  window.clearRestaurantAccessToken = () => {
    if (sessionStorage.getItem(adminTokenKey) === sessionStorage.getItem(tokenStorageKey)) {
      sessionStorage.removeItem(adminTokenKey);
    }
    sessionStorage.removeItem(tokenStorageKey);
    if (isWaiterRoute) sessionStorage.removeItem(waiterNicknameKey);
  };
  if (isWaiterRoute) syncNicknameField(sessionStorage.getItem(waiterNicknameKey));

  const logoutButton = document.getElementById('logoutButton');
  if (logoutButton) {
    logoutButton.addEventListener('click', () => {
      if (!window.confirm('Tem certeza de que deseja sair e remover o token desta tela?')) return;
      window.clearRestaurantAccessToken();
      window.location.reload();
    });
  }

  window.apiFetch = async function (url, options = {}) {
    const requestOptions = { ...options };
    const headers = new Headers(requestOptions.headers || {});
    const method = String(requestOptions.method || 'GET').toUpperCase();
    const pathname = new URL(url, window.location.origin).pathname;
    if (method === 'POST' && IDEMPOTENT_POSTS.has(pathname) && !headers.has('Idempotency-Key')) {
      headers.set('Idempotency-Key', createRequestId());
    }

    let usedToken = null;
    const send = async () => {
      await requestCredentials();
      if (isWaiterRoute) {
        const nickname = sessionStorage.getItem(waiterNicknameKey);
        if (nickname) headers.set('X-Waiter-Nickname', nickname);
      }
      usedToken = sessionStorage.getItem(tokenStorageKey);
      return window.fetch(url, authorizationOptions({ ...requestOptions, headers }, usedToken));
    };

    let response = await send();
    if (isAdminRoute && response.ok && usedToken) sessionStorage.setItem(adminTokenKey, usedToken);
    // Token inválido em qualquer tela, ou token sem perfil de administrador numa tela administrativa:
    // descarta o token salvo, pede outro uma única vez e repete a chamada.
    if (response.status === 401 || (isAdminRoute && response.status === 403)) {
      // Só descarta se outra chamada ainda não tiver obtido um token novo.
      if (sessionStorage.getItem(tokenStorageKey) === usedToken) sessionStorage.removeItem(tokenStorageKey);
      if (sessionStorage.getItem(adminTokenKey) === usedToken) sessionStorage.removeItem(adminTokenKey);
      await requestCredentials(response.status === 401
        ? 'Token inválido ou expirado. Informe o token novamente.'
        : 'Acesso negado. Esta tela exige o ADMIN_TOKEN.');
      if (sessionStorage.getItem(tokenStorageKey)) response = await send();
    }
    return response;
  };
})();
