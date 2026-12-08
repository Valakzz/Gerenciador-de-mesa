// Tela de login. Envia usuário e senha para /api/auth/login; o servidor responde
// gravando os cookies HttpOnly da sessão (JWT + refresh). Nada é guardado aqui.
(function () {
  const form = document.getElementById('loginForm');
  const userInput = document.getElementById('loginUser');
  const passwordInput = document.getElementById('loginPassword');
  const submit = document.getElementById('loginSubmit');
  const errorBox = document.getElementById('loginError');
  const toggle = document.getElementById('togglePassword');

  /** Só aceita destinos dentro do próprio sistema (evita redirecionamento para sites externos). */
  function safeNext(fallback) {
    const next = new URLSearchParams(window.location.search).get('next');
    if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\') || next.startsWith('/login')) {
      return fallback;
    }
    return next;
  }

  function showError(message) {
    errorBox.textContent = message;
    errorBox.hidden = !message;
  }

  function enter(user) {
    window.location.replace(safeNext(user?.inicio || '/'));
  }

  async function readJson(response) {
    try { return await response.json(); } catch { return {}; }
  }

  toggle.addEventListener('click', () => {
    const show = passwordInput.type === 'password';
    passwordInput.type = show ? 'text' : 'password';
    toggle.textContent = show ? 'Ocultar' : 'Mostrar';
    toggle.setAttribute('aria-pressed', String(show));
    passwordInput.focus();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const usuario = userInput.value.trim();
    const senha = passwordInput.value;
    if (!usuario || !senha) {
      showError('Informe usuário e senha.');
      (usuario ? passwordInput : userInput).focus();
      return;
    }
    showError('');
    submit.disabled = true;
    submit.textContent = 'Entrando...';
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario, senha })
      });
      const body = await readJson(response);
      if (!response.ok) {
        showError(body.error || 'Não foi possível entrar. Tente novamente.');
        passwordInput.value = '';
        passwordInput.focus();
        return;
      }
      enter(body.usuario);
    } catch {
      showError('Sem conexão com o servidor. Verifique a rede e tente novamente.');
    } finally {
      submit.disabled = false;
      submit.textContent = 'Entrar';
    }
  });

  // Quem ainda tem sessão válida (só o JWT venceu) entra direto, sem digitar a senha.
  fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
    .then(async (response) => { if (response.ok) enter((await readJson(response)).usuario); })
    .catch(() => {});
})();
