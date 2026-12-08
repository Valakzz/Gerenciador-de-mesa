// Tela de usuários (só administrador): cadastrar, mudar perfil, ativar/desativar,
// redefinir senha de outros e trocar a própria senha.
(function () {
  const ROLE_LABELS = { garcom: 'Garçom', cozinha: 'Cozinha', admin: 'Administrador' };
  const state = { users: [], me: null };

  const byId = (id) => document.getElementById(id);

  function message(text, type = '') {
    const box = byId('message');
    box.textContent = text;
    box.className = `notice ${type}`.trim();
    box.hidden = !text;
    if (text) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  async function request(url, options = {}) {
    const headers = options.body ? { 'Content-Type': 'application/json' } : {};
    const response = await window.apiFetch(url, { ...options, headers });
    if (response.status === 204) return null;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Erro ${response.status}`);
    return body;
  }

  function formatDate(value) {
    return value ? new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'Nunca';
  }

  function cell(content) {
    const td = document.createElement('td');
    if (content instanceof Node) td.append(content);
    else td.textContent = content;
    return td;
  }

  function actionButton(label, action, id, className = 'secondary') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.dataset.action = action;
    button.dataset.id = id;
    return button;
  }

  function render() {
    const container = byId('usersList');
    if (!state.users.length) {
      container.innerHTML = '<div class="empty">Nenhum usuário cadastrado.</div>';
      return;
    }
    const table = document.createElement('table');
    table.className = 'users-table';
    table.innerHTML = '<thead><tr><th>Nome</th><th>Perfil</th><th>Situação</th><th>Último acesso</th><th></th></tr></thead>';
    const tbody = document.createElement('tbody');

    for (const user of state.users) {
      const isMe = user.id === state.me?.id;
      const row = document.createElement('tr');
      row.classList.toggle('inactive', !user.ativo);

      const name = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = isMe ? `${user.nome} (você)` : user.nome;
      const login = document.createElement('div');
      login.className = 'users-login';
      login.textContent = user.usuario;
      name.append(strong, login);

      const role = document.createElement('select');
      role.dataset.role = user.id;
      role.disabled = isMe;
      for (const [value, label] of Object.entries(ROLE_LABELS)) {
        role.add(new Option(label, value, false, value === user.perfil));
      }

      const badge = document.createElement('span');
      badge.className = `users-badge ${user.ativo ? 'active' : 'inactive'}`;
      badge.textContent = user.ativo ? 'Ativo' : 'Desativado';

      const actions = document.createElement('div');
      actions.className = 'users-actions';
      actions.append(actionButton('Redefinir senha', 'reset', user.id));
      if (!isMe) {
        actions.append(user.ativo
          ? actionButton('Desativar', 'deactivate', user.id, 'danger')
          : actionButton('Reativar', 'activate', user.id));
      }

      row.append(cell(name), cell(role), cell(badge), cell(formatDate(user.ultimo_login_em)), cell(actions));
      tbody.append(row);
    }
    table.append(tbody);
    container.replaceChildren(table);
  }

  async function load() {
    try {
      state.users = await request('/api/usuarios');
      render();
    } catch (error) {
      byId('usersList').innerHTML = '';
      message(error.message, 'error');
    }
  }

  async function updateUser(id, changes, successText) {
    try {
      await request(`/api/usuarios/${id}`, { method: 'PUT', body: JSON.stringify(changes) });
      message(successText, 'success');
    } catch (error) {
      message(error.message, 'error');
    }
    await load();
  }

  byId('createUserForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    try {
      const user = await request('/api/usuarios', { method: 'POST', body: JSON.stringify(data) });
      form.reset();
      message(`Usuário "${user.usuario}" cadastrado. Passe a senha inicial pessoalmente.`, 'success');
      await load();
    } catch (error) {
      message(error.message, 'error');
    }
  });

  byId('ownPasswordForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    if (data.nova_senha !== data.confirmacao) {
      message('A nova senha e a confirmação não conferem.', 'error');
      return;
    }
    try {
      await request('/api/auth/senha', {
        method: 'PUT',
        body: JSON.stringify({ senha_atual: data.senha_atual, nova_senha: data.nova_senha })
      });
      form.reset();
      message('Senha trocada. As suas outras sessões abertas foram encerradas.', 'success');
    } catch (error) {
      message(error.message, 'error');
    }
  });

  byId('usersList').addEventListener('change', (event) => {
    const select = event.target.closest('select[data-role]');
    if (!select) return;
    updateUser(select.dataset.role, { perfil: select.value }, 'Perfil alterado. O usuário precisará entrar de novo.');
  });

  byId('usersList').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const user = state.users.find((item) => String(item.id) === button.dataset.id);
    if (!user) return;

    if (button.dataset.action === 'deactivate') {
      if (!window.confirm(`Desativar "${user.nome}"? Ele não conseguirá mais entrar.`)) return;
      await updateUser(user.id, { ativo: false }, `"${user.nome}" foi desativado.`);
    } else if (button.dataset.action === 'activate') {
      await updateUser(user.id, { ativo: true }, `"${user.nome}" foi reativado.`);
    } else if (button.dataset.action === 'reset') {
      const senha = window.prompt(`Nova senha para "${user.nome}" (mínimo 8 caracteres):`);
      if (!senha) return;
      try {
        await request(`/api/usuarios/${user.id}/senha`, { method: 'PUT', body: JSON.stringify({ senha }) });
        message(`Senha de "${user.nome}" redefinida. As sessões abertas dele foram encerradas.`, 'success');
      } catch (error) {
        message(error.message, 'error');
      }
    }
  });

  window.getCurrentUser().then((user) => {
    state.me = user;
    load();
  });
})();
