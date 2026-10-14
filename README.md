
# 🏖️ Gerenciador de Mesas - Restaurante

## 📋 Sobre o Projeto

Este **Gerenciador de Mesas** foi desenvolvido inicialmente como um projeto para a disciplina de **Web 2** no curso de ADS, com o objetivo de criar um sistema completo para gerenciamento de pedidos em restaurantes.

O sistema permite que atendentes controlem mesas, adicionem pedidos, visualizem o cardápio por categorias e imprimam contas em formato de nota fiscal térmica.


![alt text](public/images/image.png)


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
- Limpa a mesa automaticamente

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
- **CORS** - Permite requisições entre frontend e backend
- **Dotenv** - Gerenciamento de variáveis de ambiente

---

## 📊 Estrutura do Banco de Dados

### **Tabelas**

| Tabela | Descrição |
|--------|-----------|
| `categorias` | Categorias dos produtos (ex: Petiscos, Refeições) |
| `comidas` | Produtos do cardápio |
| `acompanhamentos` | Itens extras/opcionais |
| `mesas` | Mesas do restaurante |
| `pedidos` | Pedidos ativos por mesa |
| `pedidos_acompanhamentos` | Relação pedido x acompanhamento |
| `historico_pedidos` | Pedidos finalizados |
| `historico_itens` | Itens do histórico |

---

## 📁 Estrutura do Projeto

```
📂 gerenciador-de-mesas/
├── index.js                     # Inicialização HTTP
├── src/
│   ├── app.js                   # Configuração do Express e middlewares
│   ├── config/database.js       # Pool PostgreSQL
│   ├── controllers/             # Regras da API e respostas HTTP
│   ├── middleware/auth.js       # Autenticação e autorização
│   ├── models/                  # Acesso a dados reutilizável
│   └── routes/                  # Rotas web e da API
├── views/                       # Interfaces HTML
├── public/
│   ├── js/                      # JavaScript do navegador
│   ├── css/                     # Estilos
│   └── images/                  # Imagens
├── database/                    # SQL-base e scripts relacionados
├── test/                        # Testes
├── .env                         # Configuração local (não versionada)
├── package.json
└── README.md
```

O projeto segue uma organização MVC em camadas: as rotas encaminham requisições para os controladores, as views contêm as páginas HTML, e `models/` concentra o acesso a dados reutilizável. Algumas consultas e transações de negócio ainda permanecem nos controladores existentes; esta reorganização não reescreve essas regras nem altera o esquema do banco.

---

## 🔧 Como Executar o Projeto

Veja [docs/tokens-e-permissoes.md](docs/tokens-e-permissoes.md) para a diferença entre tokens, permissões e a migration necessária para uma base existente.

### **1. Pré-requisitos**
- Node.js instalado
- PostgreSQL instalado e rodando
- NPM ou Yarn

### **2. Clonar o repositório**
```bash
git clone https://github.com/seu-usuario/gerenciador-mesas.git
cd gerenciador-mesas
```

### **3. Instalar dependências**
```bash
npm install
```

### **4. Configurar o banco de dados**
Crie um banco no PostgreSQL:
```sql
CREATE DATABASE restaurante;
```

### **5. Configurar variáveis de ambiente**
Crie um arquivo `.env` na raiz do projeto:
```env
DB_USER=postgres
DB_PASSWORD=sua_senha
DB_HOST=localhost
DB_PORT=5432
DB_NAME=restaurante
PORT=8080
```

### **6. Preparar o esquema**
`database/schema.sql` é um esquema-base proposto para uma base PostgreSQL nova e vazia, não uma migration do banco legado. Confirme o ambiente e mantenha backup antes de qualquer uso; não o execute sobre uma base que contenha dados.

### **7. Iniciar o servidor**
```bash
npm start
```

### **8. Acessar o sistema**
Abra o navegador e acesse: `http://localhost:8080`

---

## 🌐 Rotas da API

| Método | Rota | Descrição |
|--------|------|-----------|
| GET | `/food` | Lista todas as comidas |
| GET | `/food/:id` | Busca comida por ID |
| GET | `/categorias` | Lista todas as categorias |
| POST | `/mesas` | Cria uma nova mesa |
| GET | `/mesas` | Lista todas as mesas |
| PUT | `/mesas/:id` | Atualiza status da mesa |
| DELETE | `/mesas/:id` | Remove uma mesa |
| POST | `/pedidos` | Cria um novo pedido |
| GET | `/pedidos/:mesaId` | Lista pedidos de uma mesa |
| PUT | `/pedidos/:id` | Atualiza quantidade do pedido |
| DELETE | `/pedidos/:id` | Remove um pedido |
| POST | `/pedidos/fechar` | Fecha a conta da mesa |

---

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
![Tela Principal](public/images/image-3.png)

### **Cardápio com Categorias**
![Cardápio](public/images/image-5.png)

### **Painel de Pedidos**
![Painel](public/images/image-4.png)

### **Impressão de Nota**
![Nota Fiscal](public/images/image-6.png)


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
- Email: Alcindo189@email.com
- GitHub: [Alcindo_Rebouças](https://github.com/AlcindoReboucas)

---

**Desenvolvido para a disciplina de Web 2**

## Esquema-base proposto

`database/schema.sql` descreve o modelo normalizado proposto para uma base PostgreSQL nova e vazia, incluindo pedidos com cabeçalho e itens e pagamentos declarados múltiplos. Ele não é uma migration do esquema legado, não migra dados e não deve ser aplicado a uma base existente sem inventário, backup e plano de migração aprovados.

O backend e as interfaces foram adaptados para cabeçalhos de pedidos, itens separados e pagamentos declarados múltiplos. O script continua sendo somente para uma base nova e isolada; ele não migra o esquema legado nem valida a estrutura de qualquer banco operacional. A raiz da aplicação encaminha para a interface do garçom; a interface legada foi retirada do fluxo padrão porque usava contratos incompatíveis.

## Atendimento do garçom e autenticação local

A tela mobile do garçom está em `http://localhost:8080/garcom`. A cozinha pode ser acessada em `http://localhost:8080/cozinha`. Ambas consomem a mesma API e o mesmo PostgreSQL.

Antes de usar, configure no `.env` apenas três tokens longos e diferentes: `GARCOM_TOKEN`, `COZINHA_TOKEN` e `ADMIN_TOKEN`. Garçom mantém as funções de atendimento e cozinha mantém as funções de preparo. O `ADMIN_TOKEN` atende caixa e gerência, incluindo administração de mesas, pedidos, fechamento e relatórios. Cada tela pede o token na primeira requisição e o mantém apenas na sessão da rota. O servidor valida o token bearer e determina o papel; valores de papel enviados pelo navegador não são aceitos como identidade. Não configure nem use `CAIXA_TOKEN` ou `GERENCIA_TOKEN`: essas funções agora pertencem ao administrador. Não compartilhe tokens entre usuários como se fossem contas individuais: este mecanismo autentica por função, não identifica individualmente funcionários e não substitui uma futura gestão de usuários/sessões.

O esquema-base contém `pedidos_requisicoes` e `caixa_fechamentos`. Os scripts `database/pedidos-idempotencia.sql` e `database/caixa-fechamentos.sql` são DDL aditivo para uma base cuja compatibilidade tenha sido confirmada; eles não substituem o esquema-base. Não os aplique a uma base operacional sem inventário, backup e plano de migração aprovados.

No fluxo atual, o frontend envia uma chave idempotente por pedido; a chave e a resposta são gravadas na transação com os dados do pedido. Reenviar a mesma chave e conteúdo recupera a resposta original.

O servidor valida mesa, produto, quantidade, observação, papel do usuário e preço (sempre obtido do cardápio). Os itens, status da mesa e registro idempotente são gravados atomicamente. A cozinha consulta `GET /pedidos/ativos`; o garçom consulta os pedidos da mesa em `GET /pedidos/:mesaId`. As duas telas atualizam por polling de cinco segundos e recuperam o estado novamente após reconexão.

Para validar o fluxo: entre em `/garcom` com o `GARCOM_TOKEN`, escolha mesa/produtos, quantidade e observação, revise e envie. Em outra aba ou dispositivo, entre em `/cozinha` com `COZINHA_TOKEN`, inicie o preparo e marque o item como pronto. A tela do garçom deverá refletir o estado atualizado em até cinco segundos. Em rede local sem HTTPS, tokens bearer podem ser interceptados por alguém com acesso à rede; use uma rede confiável e prefira HTTPS para implantação real.


## Caixa e fechamento de conta

O caixa usa `GET /caixa/contas` para listar mesas com pedidos ativos e bloqueios de entrega, e `GET /caixa/contas/:mesaId` para consultar os itens. O fechamento é permitido apenas quando todos os itens não cancelados foram entregues. A tela aceita pagamentos declarados em várias modalidades, cuja soma deve coincidir com o total devido. Não há integração financeira nem confirmação de liquidação externa.

O arquivo DDL aditivo correspondente está em `database/caixa-fechamentos.sql`; aplique-o somente após confirmar a compatibilidade do banco alvo, nunca automaticamente em produção. O fechamento usa bloqueio transacional da linha da mesa; histórico, itens, status de pedidos, liberação da mesa e chave de idempotência são confirmados juntos. Se uma etapa falhar, a transação reverte tudo. Um reenvio com a mesma chave recupera o resultado original; outro fechamento concorrente da mesma mesa não cria novo histórico nem libera a mesa novamente.
