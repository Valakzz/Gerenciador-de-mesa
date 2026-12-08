# Autenticação e permissões

O sistema tem **login individual** (usuário e senha) com **JWT**. Os antigos tokens compartilhados do `.env` (`GARCOM_TOKEN`, `COZINHA_TOKEN`, `ADMIN_TOKEN`) não existem mais e podem ser apagados do `.env`.

## Como funciona

```text
Navegador                                   Servidor                         PostgreSQL
─────────                                   ────────                         ──────────
POST /api/auth/login {usuario, senha} ───►  confere a senha (scrypt)  ─────► usuarios
                                            cria a sessão             ─────► sessoes (hash do refresh)
            ◄─── Set-Cookie: gm_access  (JWT, 10 min, HttpOnly, SameSite=Strict, Path=/)
            ◄─── Set-Cookie: gm_refresh (aleatório, 12 h, HttpOnly, SameSite=Strict, Path=/api/auth)

GET /api/mesas  (cookie gm_access)  ─────►  valida a assinatura do JWT (sem ir ao banco)
            ◄─── 401 quando o JWT venceu
POST /api/auth/refresh (gm_refresh) ─────►  troca o refresh por um novo (rotação) ──► sessoes
            ◄─── novos cookies; o navegador repete a chamada original
POST /api/auth/logout               ─────►  apaga a sessão                    ─────► sessoes
```

| Peça          | Onde fica                                                                                  | Por quê                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Senha         | Só o hash **scrypt** com sal aleatório (`usuarios.senha_hash`)                             | Vazamento do banco não revela senhas. Os parâmetros ficam no próprio hash e podem subir no futuro (`needsRehash`).                          |
| Access token  | **JWT HS256**, assinado com `JWT_SECRET`, dura 10 min, cookie `gm_access`                  | A API valida sem consultar o banco. O algoritmo é fixo na verificação (`alg: none` e outros são recusados).                                 |
| Refresh token | 256 bits aleatórios, cookie `gm_refresh` restrito a `/api/auth`; no banco só o **SHA-256** | Permite sair de verdade: apagar a linha em `sessoes` encerra a sessão. É **trocado a cada uso** (um refresh antigo reutilizado é recusado). |
| Cookies       | `HttpOnly` + `SameSite=Strict` (+ `Secure` com `SESSION_COOKIE_SECURE=true`)               | O JavaScript da página não lê os tokens (protege contra XSS) e outros sites não conseguem usá-los (CSRF).                                   |

Proteções adicionais:

- **Força bruta**: no máximo `LOGIN_FAILURES_PER_15_MIN` (padrão 10) logins errados por IP + usuário a cada 15 min.
- **Enumeração de usuários**: usuário inexistente e senha errada dão a mesma mensagem e levam o mesmo tempo.
- **CSRF**: além do `SameSite=Strict`, escritas (`POST/PUT/DELETE`) com `Origin` de outro site ou `Sec-Fetch-Site: cross-site` recebem 403.
- **Redirecionamento aberto**: o `?next=` do login só aceita caminhos internos.
- **Identidade**: perfil e nome vêm do JWT assinado. O antigo cabeçalho `X-Waiter-Nickname` é ignorado; o pedido do garçom é gravado com o nome do usuário logado.
- **Revogação**: senha trocada ou redefinida, usuário desativado ou perfil alterado apagam as sessões daquele usuário. Como o JWT vale por até 10 min, o acesso termina no máximo nesse prazo (configurável em `ACCESS_TOKEN_MINUTES`).
- O servidor **não inicia** sem um `JWT_SECRET` de pelo menos 32 caracteres.

## Perfis

| Perfil    | Tela inicial   | Pode usar                                                                                                                                                                                                       |
| --------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `garcom`  | `/garcom`      | Consultar mesas e cardápio; criar pedidos (no próprio nome); ver "Meus pedidos"; confirmar entrega dos próprios pedidos prontos e dos pedidos da Administração; alterar quantidade e cancelar itens permitidos. |
| `cozinha` | `/cozinha`     | Consultar pedidos de preparo e marcar "Em preparo" ou "Pronto".                                                                                                                                                 |
| `admin`   | `/gerenciador` | Tudo: mesas, pedidos, caixa, relatórios, estoque, cozinha e **usuários** (`/usuarios`).                                                                                                                         |

Abrir uma tela sem estar logado leva ao `/login?next=<tela>`; abrir uma tela de outro perfil leva à tela inicial do próprio perfil. O `/cardapio` (cardápio público) e o `/health` não exigem login.

## Primeiro acesso

1. Gere o segredo e coloque no `.env`:

   ```bash
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
   ```

   ```env
   JWT_SECRET=<valor gerado>
   ```

2. Aplique as migrations (cria `usuarios` e `sessoes`): `npm run db:migrate`
3. Crie o primeiro administrador pelo terminal (a senha é digitada sem aparecer na tela): `npm run usuario:criar`
4. Entre em `/login`. Os demais usuários são cadastrados pela tela **Usuários** (`/usuarios`), onde também se muda perfil, desativa/reativa e redefine senhas.

O nome exibido do usuário é único, porque é ele que identifica o garçom nos pedidos. "Administração" é reservado aos pedidos lançados pelo admin.

## Rotas de autenticação

| Método e rota                             | Acesso              | Uso                                                                                                                                     |
| ----------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/login`                    | público             | `{ usuario, senha }` → grava os cookies e devolve `{ usuario: { id, usuario, nome, perfil, inicio } }`.                                 |
| `POST /api/auth/refresh`                  | cookie `gm_refresh` | Troca o refresh e emite um JWT novo. 401 se a sessão acabou.                                                                            |
| `POST /api/auth/logout`                   | qualquer            | Apaga a sessão e os cookies.                                                                                                            |
| `GET /api/auth/me`                        | logado              | Usuário atual.                                                                                                                          |
| `PUT /api/auth/senha`                     | logado              | `{ senha_atual, nova_senha }`; encerra as outras sessões do usuário.                                                                    |
| `GET /api/usuarios`, `POST /api/usuarios` | admin               | Lista / cadastra `{ usuario, nome, perfil, senha }`.                                                                                    |
| `PUT /api/usuarios/:id`                   | admin               | Altera `nome`, `perfil` e/ou `ativo`. O admin não pode se desativar nem tirar o próprio perfil, e sempre sobra ao menos um admin ativo. |
| `PUT /api/usuarios/:id/senha`             | admin               | Redefine a senha `{ senha }` e encerra as sessões do usuário.                                                                           |

## Configuração (`.env`)

| Variável                    | Padrão          | Uso                                                                                                        |
| --------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------- |
| `JWT_SECRET`                | — (obrigatória) | Segredo de assinatura dos JWTs, mín. 32 caracteres. Nunca versionar. Trocar este valor desloga todo mundo. |
| `ACCESS_TOKEN_MINUTES`      | `10`            | Validade do JWT.                                                                                           |
| `SESSION_TTL_HOURS`         | `12`            | Duração máxima da sessão (um turno).                                                                       |
| `SESSION_COOKIE_SECURE`     | `false`         | Use `true` quando o sistema estiver atrás de HTTPS.                                                        |
| `LOGIN_FAILURES_PER_15_MIN` | `10`            | Limite de logins errados por IP + usuário.                                                                 |

Em rede local sem HTTPS, alguém na mesma rede pode capturar o tráfego. Para implantação real, use HTTPS e `SESSION_COOKIE_SECURE=true`.

## Código

| Camada                        | Arquivo                                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| Configuração                  | `src/config/auth.js`                                                                                     |
| Hash de senha / JWT / cookies | `src/lib/password.js`, `src/lib/jwt.js`, `src/lib/cookies.js`                                            |
| Validação de entrada          | `src/lib/userValidators.js`                                                                              |
| Acesso ao banco               | `src/repositories/usuariosRepository.js`, `src/repositories/sessoesRepository.js`                        |
| Regras                        | `src/services/authService.js`, `src/services/usuariosService.js`                                         |
| HTTP                          | `src/controllers/authController.js`, `src/controllers/usuariosController.js`, `src/routes/authRoutes.js` |
| Middlewares                   | `src/middleware/auth.js` (`authenticate`, `allowRoles`, `requirePage`, `rejectCrossSite`)                |
| Navegador                     | `public/js/core/api.js` (renovação automática do JWT e menu do usuário), `public/js/pages/login.js`      |
