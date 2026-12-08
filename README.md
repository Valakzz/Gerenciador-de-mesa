# 🏖️ Gerenciador de Mesas - Restaurante

## 📋 Sobre o Projeto

Este **Gerenciador de Mesas** foi desenvolvido inicialmente como um projeto para a disciplina de **Web 2** no curso de ADS, com o objetivo de criar um sistema completo para gerenciamento de pedidos em restaurantes.

O sistema permite que atendentes controlem mesas, adicionem pedidos, visualizem o cardápio por categorias e imprimam contas em formato de nota fiscal térmica.

![alt text](docs/images/image.png)

---

## 🚀 Funcionalidades

### ✅ **Gerenciamento de Mesas**

- Criar novas mesas (salvas automaticamente no banco de dados)
- Visualizar status das mesas (Livre / Ocupada)
- Listar todas as mesas disponíveis

### 📝 **Gerenciamento de Pedidos**

- Adicionar itens do cardápio à mesa
- Agrupar itens repetidos (aumenta a quantidade)
- Remover itens individualmente
- Atualizar status da mesa para "Ocupada" automaticamente

### 📋 **Cardápio Interativo**

- Exibição do cardápio organizado por categorias
- Filtro por categoria (Petiscos, Refeições, Frutos do Mar, Bebidas, Sobremesas, Porções, Extras)
- Visualização de descrição e preço dos itens
- Badge com quantidade de itens adicionados

### 🖨️ **Impressão de Conta**

- Formato de nota fiscal térmica (80mm)
- Layout profissional com cabeçalho, itens, totais e rodapé
- Código de barras simulado
- Linha de corte para impressão
- Auto-impressão ao abrir a janela

### 💰 **Fechamento de Conta**

- Salva pedidos no histórico
- Registra forma de pagamento
- Aplica descontos
- Divide o pagamento entre formas e permite fechar quantidades selecionadas
- Persiste pagamentos parciais no histórico, mantendo o saldo não pago em aberto
- Registra dinheiro recebido e troco separadamente do valor aplicado à conta
- Libera a mesa após todas as unidades terem sido pagas ou canceladas

### 🔔 **Notificações**

- Atualiza cozinha, pedidos do garçom, mesas e caixa em tempo real: o servidor avisa as telas por Server-Sent Events (`/api/eventos`) e elas buscam os dados novos. Uma verificação a cada 30 s cobre quedas de conexão.
- Persiste eventos de pedido recebido e pedido pronto no PostgreSQL, com avisos visuais sem recarregar a página.
- O botão **Ativar som** habilita alertas sonoros após a interação exigida pelos navegadores. Se áudio não estiver disponível, os avisos visuais continuam ativos.
- Agrupa produtos idênticos e permite cancelar unidades sem apagar unidades já pagas.

### 📦 **Relatórios e estoque**

- O caixa apresenta fechamentos diários por data, totais por forma de pagamento, descontos, garçons e valores recebidos/troco.
- A tela `/estoque` permite que administradores cadastrem insumos, consultem saldos mínimos, registrem entradas, saídas e ajustes, e consultem o histórico.
- O estoque é controlado manualmente. Não há baixa automática por venda, pois o sistema não mantém receitas nem vínculos entre produtos e insumos.

### 🥤 **Itens de entrega direta**

- Produtos que não passam pela cozinha (ex.: bebidas) são lançados já como **entregues**. Isso é configurado no banco, não deduzido pelo nome do produto:
  - `categorias.entrega_direta = TRUE` vale para todos os produtos da categoria;
  - `comidas.entrega_direta` permite exceções por produto (`NULL` herda da categoria).
- Exemplo: `UPDATE categorias SET entrega_direta = TRUE WHERE nome = 'Bebidas';`

---

## 🛠️ Tecnologias Utilizadas

### **Frontend**

- **HTML5** - Estrutura do site
- **CSS3** - Estilização e responsividade
- **JavaScript (ES6+)** - Lógica do sistema, consumo de API

### **Backend**

- **Node.js** - Ambiente de execução
- **Express.js** - Framework para API REST
- **PostgreSQL** - Banco de dados relacional
- **Pg** - Driver para conexão com PostgreSQL
- **Helmet** - Cabeçalhos de segurança e Content Security Policy
- **express-rate-limit** - Limite de requisições e proteção contra força bruta no login
- **jsonwebtoken** - Access tokens JWT (login com usuário e senha; ver [docs/autenticacao.md](docs/autenticacao.md))
- **Pino** - Logs estruturados (JSON)
- **Dotenv** - Gerenciamento de variáveis de ambiente

### **Qualidade**

- **node:test** - Testes unitários e de integração com PostgreSQL
- **ESLint** - Análise estática (`npm run lint`)
- **GitHub Actions** - CI com PostgreSQL de teste (`.github/workflows/ci.yml`)

---

## 📊 Estrutura do Banco de Dados

### **Tabelas**

| Tabela | Descrição |
| ------ | --------- |

| `categorias` | Categorias dos produtos (ex: Petiscos, Refeições) |

| `comidas` | Produtos do cardápio |

| `mesas` | Mesas do restaurante |

| `pedidos` | Cabeçalhos de pedidos ativos, vinculados a uma mesa e a um garçom |

| `pedido_itens` | Produtos, quantidades, preço congelado e status de preparo |

| `historico_pedidos` / `historico_itens` | Fechamentos e unidades efetivamente pagas |

| `pagamentos_declarados` | Pagamentos aplicados, dinheiro recebido e troco |

| `itens_estoque` / `movimentacoes_estoque` | Saldo manual de insumos e trilha de movimentações |

| `pedidos_notificacoes` | Eventos persistidos de pedido recebido e pronto |

---

## 📁 Estrutura do Projeto

```md
📂 gerenciador-de-mesas/
├── index.js # Inicialização HTTP e encerramento gracioso
├── src/
│ ├── app.js # Express: segurança, logs, rotas e tratamento de erros
│ ├── config/ # .env, pool PostgreSQL e configuração do login
│ ├── routes/ # Páginas (webRoutes), API em /api (apiRoutes) e /api/auth (authRoutes)
│ ├── middleware/auth.js # JWT, autorização por perfil, proteção de páginas e CSRF
│ ├── controllers/ # Camada HTTP: lê a requisição e responde
│ ├── services/ # Regras de negócio (e SQL dos domínios antigos)
│ ├── repositories/ # Acesso ao banco de usuários e sessões
│ ├── lib/ # Erros, validações, senha, JWT, cookies, transações, logger, eventos
│ └── db/migrate.js # Executor de migrations
├── scripts/ # npm run db:migrate / db:seed / usuario:criar
├── database/
│ ├── migrations/ # NNN_descricao.sql, aplicadas em ordem
│ └── seeds/exemplo.sql # Cardápio e mesas de exemplo
├── views/ # Páginas HTML
├── public/
│ ├── js/core/ # api.js (login/JWT), utils, tempo real, notificações, campo de dinheiro
│ ├── js/components/ # Peças reutilizadas: divisão de conta, recibo, fechamento do gerenciador
│ ├── js/pages/ # Um script por tela (login, garcom, cozinha, gerenciador, caixa, estoque, usuarios)
│ ├── css/base/ # tokens.css (único lugar com cores) e base.css (reset e elementos HTML)
│ ├── css/components/ # Peças usadas em mais de uma tela (botões, cabeçalho, cartões, selos...)
│ └── css/pages/ # Um CSS por tela; o gerenciador tem uma pasta (layout, cardápio, painel, mapa).
│ # Guia de onde colocar cada regra: public/css/README.md
├── test/ # Testes unitários e de integração
├── docs/ # Arquitetura, autenticação e capturas de tela
├── docker-compose.yml # PostgreSQL de desenvolvimento e de teste
└── .env # Configuração local (não versionada)
```

As rotas aplicam autenticação e encaminham para os **controllers**, que leem a requisição e chamam os **services**. Os services concentram as regras de negócio e o SQL de cada domínio (mesas, pedidos, caixa, estoque, cardápio, notificações).

---

## 🔧 Como Executar o Projeto

Veja [docs/autenticacao.md](docs/autenticacao.md) para o login, perfis e segurança.

### **1. Pré-requisitos**

- Node.js 20 ou superior
- PostgreSQL 14+ (ou Docker, usando o `docker-compose.yml` do projeto)

### **2. Clonar o repositório e instalar dependências**

```bash
git clone https://github.com/seu-usuario/gerenciador-mesas.git
cd gerenciador-mesas
npm install
```

### **3. Configurar variáveis de ambiente**

Copie `.env.example` para `.env`, preencha as credenciais do banco e defina `JWT_SECRET` (mínimo 32 caracteres; o próprio arquivo traz o comando para gerar). Sem ele o servidor não inicia.

### **4. Banco de dados**

Com Docker (opcional):

```bash
docker compose up -d db
```

Crie ou atualize o esquema e, se quiser, carregue o cardápio de exemplo:

```bash
npm run db:migrate   # aplica as migrations pendentes de database/migrations
npm run db:seed      # opcional: cardápio e 10 mesas de exemplo
npm run usuario:criar  # cria o primeiro administrador (pede a senha no terminal)
```

As migrations aplicadas ficam registradas na tabela `schema_migrations`, então `npm run db:migrate` pode ser executado a cada atualização do sistema: só o que falta é aplicado, cada arquivo em sua própria transação. Todas as migrations são idempotentes, o que permite usá-las também em bases criadas antes deste mecanismo. **Faça backup antes de atualizar uma base com dados reais.**

Para criar uma alteração de banco, adicione um arquivo `database/migrations/NNN_descricao.sql` com o próximo número.

### **5. Iniciar o servidor**

```bash
npm start      # produção
npm run dev    # desenvolvimento: reinicia ao salvar e mostra logs legíveis
```

### **6. Acessar o sistema**

O terminal mostra os endereços na rede local, por exemplo:

- Login: `http://<ip>:8080/login`
- Garçom: `http://<ip>:8080/garcom`
- Cozinha: `http://<ip>:8080/cozinha`
- Gerenciador: `http://<ip>:8080/gerenciador`
- Caixa: `http://<ip>:8080/caixa`
- Estoque: `http://<ip>:8080/estoque`

- Usuários: `http://<ip>:8080/usuarios` (admin)

Cada pessoa entra com o próprio usuário e senha e cai na tela do seu perfil. Consulte [docs/arquitetura.md](docs/arquitetura.md) e [docs/autenticacao.md](docs/autenticacao.md).

---

## 🌐 Rotas da API

Todas as rotas da API ficam sob o prefixo **`/api`** e exigem login (cookie de sessão com JWT, gravado por `POST /api/auth/login`). As páginas (`/garcom`, `/caixa`, `/estoque`...) ficam na raiz.

| Método | Rota | Descrição |
| ------ | ---- | --------- |

| GET | `/api/food` | Lista os produtos ativos |
| GET | `/api/food/:id` | Busca produto por ID |
| GET | `/api/categorias` | Lista as categorias |
| POST | `/api/mesas` | Cria uma nova mesa (admin) |
| GET | `/api/mesas` | Lista as mesas com totais e estado visual |
| POST | `/api/mesas/:id/impressao` | Registra a impressão da conta (admin) |
| PUT | `/api/mesas/:id` | Atualiza status da mesa (admin) |
| DELETE | `/api/mesas/:id` | Remove uma mesa sem pedidos (admin) |
| POST | `/api/pedidos` | Cria um pedido (exige `Idempotency-Key`) |
| GET | `/api/pedidos/:mesaId` | Lista os itens abertos de uma mesa |
| GET | `/api/pedidos/meus` | Lista os pedidos do garçom autenticado |
| GET | `/api/pedidos/ativos` | Lista itens que a cozinha precisa preparar |
| GET | `/api/pedidos/notificacoes` | Notificações de pedido com cursor |
| PUT | `/api/pedidos/:id` | Atualiza quantidade ou status de preparo |
| DELETE | `/api/pedidos/:id` | Cancela unidades de um item |
| POST | `/api/pedidos/fechar` | Fecha a conta, total ou parcial (admin, exige `Idempotency-Key`) |
| GET | `/api/caixa/contas` | Lista contas abertas (admin) |
| GET | `/api/caixa/contas/:mesaId` | Itens, quantidades restantes e totais (admin) |
| GET | `/api/caixa/relatorio?data=AAAA-MM-DD` | Fechamentos e totais por data (admin) |
| GET/POST | `/api/estoque` | Lista/cadastra itens (admin) |
| PUT | `/api/estoque/:id` | Atualiza dados de um item (admin) |
| POST | `/api/estoque/:id/movimentacoes` | Registra entrada, saída ou ajuste (admin) |
| GET | `/api/estoque/:id/movimentacoes` | Consulta movimentações (admin) |
| POST | `/api/estoque/:id/inativar` | Inativa item sem apagar o histórico (admin) |
| GET | `/api/eventos` | Canal Server-Sent Events de atualizações (qualquer perfil) |
| GET | `/health` | Verificação de saúde (sem autenticação) |

---

## Testes

```bash
npm test        # testes unitários (os de integração são pulados sem banco)
npm run lint    # análise estática
```

Os fluxos de integração precisam de um PostgreSQL descartável cujo banco se chame `gm_test` (ou comece com `gm_test_` / `gerenciador_mesas_test_`):

```bash
docker compose up -d db-test   # PostgreSQL de teste na porta 55432, em memória
npm run test:db
```

O CI (GitHub Actions) roda lint e todos os testes com PostgreSQL a cada push.

## 🎯 Funcionalidades em Destaque

### **Cardápio por Categorias**

O cardápio é organizado em categorias para facilitar a navegação:

- 🍤 Petiscos
- 🍽️ Refeições
- 🦐 Frutos do Mar
- 🥤 Bebidas
- 🍰 Sobremesas
- 🍟 Porções
- ➕ Extras

### **Painel de Controle**

Ao selecionar uma mesa, o painel lateral exibe:

- Status da mesa (Livre/Ocupada)
- Lista completa de pedidos com quantidades
- Total da conta
- Botões para adicionar itens, imprimir e fechar conta

### **Impressão de Nota Fiscal**

A impressão é otimizada para papel térmico de 80mm com:

- Cabeçalho personalizado do restaurante
- Listagem de itens com quantidades e preços
- Cálculo de subtotal e total
- Forma de pagamento e troco
- Código de barras simulado
- Mensagem de agradecimento
- Linha de corte automática

---

## 📸 Capturas de Tela

### **Tela Principal**

![Tela Principal](docs/images/image-3.png)

### **Cardápio com Categorias**

![Cardápio](docs/images/image-5.png)

### **Painel de Pedidos**

![Painel](docs/images/image-4.png)

### **Impressão de Nota**

![Nota Fiscal](docs/images/image-6.png)

---

## 👨‍💻 Autores

- **Alcindo Rebouças** - Desenvolvedor - [GitHub](https://github.com/AlcindoReboucas)
- **Sara Rebeka** - Desenvolvedora - [GitHub](https://github.com/SaraRebeka)

---

## 🙏 Agradecimentos

- Professores e colegas da disciplina de Web 2
- Comunidade open-source pelas ferramentas utilizadas

---

## 📞 Contato

Para dúvidas ou sugestões, entre em contato:

- Email: <Alcindo189@gmail.com>
- GitHub: [Alcindo_Rebouças](https://github.com/AlcindoReboucas)

---

## Atendimento do garçom

A tela mobile do garçom está em [`http://localhost:8080/garcom`](http://localhost:8080/garcom). A cozinha pode ser acessada em [`http://localhost:8080/cozinha`](http://localhost:8080/cozinha). Ambas consomem a mesma API e o mesmo PostgreSQL.

Cada funcionário entra com o próprio usuário (cadastrado pelo admin em `/usuarios`). O servidor determina perfil e nome pelo JWT; nada enviado pelo navegador é aceito como identidade, e os pedidos do garçom ficam no nome do usuário logado. Detalhes em [docs/autenticacao.md](docs/autenticacao.md).

As tabelas `pedidos_requisicoes` e `caixa_fechamentos` (criadas pelas migrations) guardam as chaves idempotentes de pedidos e fechamentos.

No fluxo atual, o frontend envia uma chave idempotente por pedido; a chave e a resposta são gravadas na transação com os dados do pedido. Reenviar a mesma chave e conteúdo recupera a resposta original.

O servidor valida mesa, produto, quantidade, observação, papel do usuário e preço (sempre obtido do cardápio). Os itens, status da mesa e registro idempotente são gravados atomicamente. A cozinha consulta `GET /api/pedidos/ativos`; o garçom consulta os pedidos da mesa em `GET /api/pedidos/:mesaId`. As telas são avisadas de mudanças por Server-Sent Events e recarregam o estado ao reconectar.

Para validar o fluxo: entre em `/login` com um usuário garçom, escolha mesa/produtos, quantidade e observação, revise e envie. Em outra aba ou dispositivo, entre com um usuário da cozinha, inicie o preparo e marque o item como pronto. A tela do garçom deverá refletir o estado atualizado em instantes. Em rede local sem HTTPS, os cookies de sessão podem ser interceptados por alguém com acesso à rede; use uma rede confiável e, em implantação real, HTTPS com `SESSION_COOKIE_SECURE=true`.

## Caixa e fechamento de conta

O caixa usa `GET /api/caixa/contas` para listar mesas com pedidos ativos e bloqueios de entrega, e `GET /api/caixa/contas/:mesaId` para consultar os itens. O fechamento é permitido apenas quando todos os itens não cancelados foram entregues. A tela aceita pagamentos declarados em várias modalidades, cuja soma deve coincidir com o total devido. Não há integração financeira nem confirmação de liquidação externa.

O fechamento usa bloqueio transacional da linha da mesa; histórico, itens, status de pedidos, liberação da mesa e chave de idempotência são confirmados juntos. Se uma etapa falhar, a transação reverte tudo. Um reenvio com a mesma chave recupera o resultado original; outro fechamento concorrente da mesma mesa não cria novo histórico nem libera a mesa novamente.
