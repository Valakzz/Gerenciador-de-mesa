(function () {
  const route = window.location.pathname;
  const tokenStorageKey = `restaurantAccessToken:v2:${route}`;
  const waiterNicknameKey = 'restaurantWaiterNickname';
  let managerTokenRefresh = null;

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

  function promptForToken(message) {
    const value = window.prompt(message)?.trim();
    if (!value) return null;
    sessionStorage.setItem(tokenStorageKey, value);
    return value;
  }

  function ensureWaiterNickname() {
    let nickname = sessionStorage.getItem(waiterNicknameKey);
    if (!nickname) {
      nickname = window.prompt('Informe seu apelido de garçom:')?.trim() || '';
      if (nickname) sessionStorage.setItem(waiterNicknameKey, nickname);
    }
    const input = document.getElementById('waiterNickname');
    if (input) input.value = nickname;
    return nickname;
  }

  window.createRequestId = createRequestId;
  window.clearRestaurantAccessToken = () => {
    sessionStorage.removeItem(tokenStorageKey);
    if (route === '/garcom') sessionStorage.removeItem(waiterNicknameKey);
  };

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
    if (method === 'POST' && ['/pedidos', '/pedidos/fechar'].includes(pathname) && !headers.has('Idempotency-Key')) {
      headers.set('Idempotency-Key', createRequestId());
    }
    requestOptions.headers = headers;

    const tokenPrompt = route === '/gerenciador' || route === '/caixa' || route === '/estoque'
      ? 'Informe o ADMIN_TOKEN para acessar esta tela:'
      : 'Informe o token de acesso da sua função:';
    let token = sessionStorage.getItem(tokenStorageKey) || promptForToken(tokenPrompt);

    if (route === '/garcom') {
      const nickname = ensureWaiterNickname();
      if (!nickname) {
        window.alert('O apelido do garçom é obrigatório para continuar.');
        return window.fetch(url, requestOptions);
      }
      headers.set('X-Waiter-Nickname', nickname);
    }

    requestOptions.headers = headers;
    let response = await window.fetch(url, authorizationOptions(requestOptions, token));
    if (['/gerenciador', '/caixa', '/estoque'].includes(route) && [401, 403].includes(response.status)) {
      if (!managerTokenRefresh) {
        sessionStorage.removeItem(tokenStorageKey);
        managerTokenRefresh = Promise.resolve(promptForToken(
          response.status === 401
            ? 'Token inválido. Informe o ADMIN_TOKEN para acessar o gerenciador:'
            : 'Acesso negado. O gerenciador exige ADMIN_TOKEN. Informe o token de administrador:'
        )).finally(() => { managerTokenRefresh = null; });
      }
      token = await managerTokenRefresh;
      if (token) response = await window.fetch(url, authorizationOptions(requestOptions, token));
    }
    return response;
  };
})();
