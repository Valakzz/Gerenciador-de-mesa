# Documentação técnica do sistema

Este documento descreve o comportamento implementado. Não inclua nele tokens, senhas, URLs com credenciais ou dados reais de clientes.

## Arquitetura

- Aplicação Node.js/Express com páginas HTML, CSS e JavaScript no navegador.
- PostgreSQL acessado pelo `pg`; as regras de negócio ficam principalmente em controladores.
- Login individual com usuário e senha (hash scrypt). A sessão usa **JWT** de curta duração em cookie HttpOnly + refresh token rotativo guardado (como hash) na tabela `sessoes`. O backend determina perfil e nome pelo JWT; o navegador não escolhe a própria identidade. Detalhes em [autenticacao.md](autenticacao.md).
- Camadas: `routes` (autenticação/autorização) → `controllers` (HTTP) → `services` (regras de negócio) → `repositories` (SQL de usuários e sessões; os domínios mais antigos ainda fazem SQL direto no service). Configuração em `src/config` (`env.js` carrega o .env uma vez). Utilitários comuns ficam em `src/lib` (erros, validações, senha, JWT, cookies, transações, logger, barramento de eventos).
- Frontend: `public/js/core` (cliente da API com renovação do JWT, utilitários, tempo real, notificações), `public/js/components` (peças reutilizadas entre telas) e `public/js/pages` (um script por tela). CSS em `public/css/base` (`tokens.css`, único lugar com cores, e `base.css`, reset e elementos HTML), `public/css/components` (uma peça reutilizável por arquivo) e `public/css/pages` (um arquivo por tela; o gerenciador tem uma pasta). Ordem de carregamento: tokens → base → componentes → tela, com a tela sempre por último. Guia em `public/css/README.md`.
- As telas são avisadas de mudanças em tempo real por Server-Sent Events (`GET /api/eventos`); o evento indica apenas o que mudou (`mesas`, `pedidos`, `caixa`, `estoque`) e a tela busca os dados pela API, sujeita às permissões do perfil. Uma verificação a cada 30 s cobre quedas de conexão. Os eventos de pedido recebido/pronto continuam gravados no banco (`pedidos_notificacoes`) para que nenhum aviso se perca.
- Segurança: Helmet com Content Security Policy (sem scripts ou handlers inline), sem CORS (front e API na mesma origem), cookies HttpOnly/SameSite=Strict, recusa de escritas vindas de outra origem (CSRF), limite de requisições por IP e limite de logins errados por IP + usuário. Logs estruturados com Pino; os cabeçalhos `Authorization` e `Cookie` são ocultados.
- Itens de entrega direta (ex.: bebidas) são definidos por `categorias.entrega_direta` / `comidas.entrega_direta` e entram já como `entregue`.

## Entidades e relações

| Entidade                | Responsabilidade e relações                                                                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `categorias`            | Categorias do cardápio; uma categoria pode estar associada a vários registros em `comidas`.                                                                           |
| `comidas`               | Produtos e preços atuais do cardápio.                                                                                                                                 |
| `mesas`                 | Mesas identificadas por número; uma mesa pode ter vários cabeçalhos em `pedidos`.                                                                                     |
| `pedidos`               | Cabeçalho com mesa, responsável (`garcom_nickname`), estado e datas.                                                                                                  |
| `pedido_itens`          | Linhas do pedido, com snapshot de nome/preço, quantidade, observação e estado de preparo. `quantidade_cancelada` registra unidades canceladas sem eliminar as demais. |
| `historico_pedidos`     | Um fechamento financeiro, com subtotal, desconto, total e snapshot do número da mesa.                                                                                 |
| `historico_itens`       | Unidades efetivamente pagas em cada fechamento, vinculadas às linhas originais quando disponíveis. A soma por `pedido_item_id` determina o saldo não pago.            |
| `pagamentos_declarados` | Valores aplicados ao fechamento, forma de pagamento, valor recebido em dinheiro e troco.                                                                              |
| `pedidos_requisicoes`   | Chaves, fingerprints e respostas para repetição idempotente de criação de pedidos.                                                                                    |
| `caixa_fechamentos`     | Chaves, fingerprints e respostas para repetição idempotente de fechamento.                                                                                            |
| `pedidos_notificacoes`  | Eventos persistidos de pedido recebido e pedido pronto; existe no máximo um evento de cada tipo por pedido.                                                           |
| `itens_estoque`         | Cadastro manual de insumos, unidade de medida, saldo, quantidade mínima e estado ativo.                                                                               |
| `movimentacoes_estoque` | Histórico de entrada, saída e ajuste, com saldos anterior/novo e chave idempotente.                                                                                   |
| `mesa_impressoes`       | Último horário de impressão da conta de uma mesa.                                                                                                                     |
| `usuarios`              | Login (`usuario`), nome exibido (único; identifica o garçom nos pedidos), hash scrypt da senha, perfil e situação.                                                    |
| `sessoes`               | Uma linha por login: hash do refresh token, validade, IP e navegador. Apagar a linha encerra a sessão.                                                                |

O saldo aberto de uma linha é `quantidade - quantidade_cancelada - SUM(historico_itens.quantidade)`. As rotas de caixa e os estados da mesa usam esse saldo. O histórico mantém os registros de cobrança parciais, enquanto a mesa continua ocupada até não haver unidades ativas.

O estoque é exclusivamente manual: não há receitas ou relação entre `comidas` e insumos que permita calcular baixas automáticas com segurança.

## Perfis e autorização

| Papel     | Operações principais                                                                                                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `garcom`  | Consultar mesas/cardápio; criar pedidos; consultar seus pedidos e notificações de pedidos prontos; confirmar entregas de pedidos autorizados; alterar quantidades pendentes e cancelar unidades permitidas. |
| `cozinha` | Consultar pedidos ativos; mudar estados para `em_preparo` ou `pronto`; receber eventos de novos pedidos.                                                                                                    |
| `admin`   | Gerenciar mesas e pedidos, consultar notificações, operar caixa, ver relatórios e administrar estoque.                                                                                                      |

As rotas do caixa e do estoque são exclusivas de `admin`. A tela de caixa aceita pagamentos somente após os itens selecionados estarem entregues. O desconto não pode exceder o subtotal selecionado e a soma dos pagamentos deve corresponder ao valor devido.

O responsável pelo pedido do garçom é o nome do usuário logado, lido do JWT assinado pelo servidor (o antigo cabeçalho `X-Waiter-Nickname` é ignorado). Pedidos lançados pelo admin ficam como **Administração**.

## API operacional

As rotas abaixo ficam sob o prefixo `/api` (ex.: `GET /api/mesas`) e exigem login (cookie `gm_access` com o JWT; ver [autenticacao.md](autenticacao.md)). `GET /health` (fora do prefixo) não exige autenticação.

| Método e rota                                        | Acesso                 | Uso                                                                                                      |
| ---------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /food`, `GET /food/:id`, `GET /categorias`      | garçom, cozinha, admin | Leitura do cardápio.                                                                                     |
| `GET /mesas`                                         | garçom, cozinha, admin | Consulta de mesas e estado visual.                                                                       |
| `POST /mesas`, `PUT /mesas/:id`, `DELETE /mesas/:id` | admin                  | Administração de mesas.                                                                                  |
| `POST /mesas/:id/impressao`                          | admin                  | Registra a impressão da conta.                                                                           |
| `POST /pedidos`                                      | garçom, admin          | Cria pedido; usar `Idempotency-Key` UUID.                                                                |
| `GET /pedidos/:mesaId`                               | garçom, cozinha, admin | Consulta pedidos da mesa.                                                                                |
| `GET /pedidos/meus`                                  | garçom                 | Consulta pedidos associados ao apelido da sessão e pedidos administrativos abertos.                      |
| `GET /pedidos/ativos`                                | cozinha, admin         | Consulta linhas ativas para preparo.                                                                     |
| `GET /pedidos/notificacoes?cursor=<id>`              | garçom, cozinha, admin | Busca eventos posteriores ao cursor. Sem cursor, retorna o ponto inicial sem reproduzir eventos antigos. |
| `PUT /pedidos/:id`                                   | garçom, cozinha, admin | Atualiza quantidade ou status conforme o papel e as transições permitidas.                               |
| `DELETE /pedidos/:id`                                | garçom, admin          | Cancela as unidades restantes; `{ "quantidade": n }` cancela apenas `n`.                                 |
| `GET /caixa/contas`, `GET /caixa/contas/:mesaId`     | admin                  | Lista contas abertas e consulta saldo por linha.                                                         |
| `POST /pedidos/fechar`                               | admin                  | Fecha itens/quantidades selecionados; usar `Idempotency-Key` UUID.                                       |
| `GET /caixa/relatorio?data=AAAA-MM-DD`               | admin                  | Retorna fechamentos e totais por data. Sem data, usa `CURRENT_DATE` do PostgreSQL.                       |
| `GET /estoque`, `POST /estoque`                      | admin                  | Lista e cadastra insumos.                                                                                |
| `PUT /estoque/:id`                                   | admin                  | Atualiza cadastro e quantidade mínima.                                                                   |
| `POST /estoque/:id/movimentacoes`                    | admin                  | Registra movimento com `Idempotency-Key` UUID. Tipos: `entrada`, `saida`, `ajuste`.                      |
| `GET /estoque/:id/movimentacoes`                     | admin                  | Consulta até 100 movimentos mais recentes.                                                               |
| `POST /estoque/:id/inativar`                         | admin                  | Inativa o cadastro sem apagar histórico.                                                                 |

O formato das respostas pode ser consultado nos controladores e nas interfaces que consomem cada rota; erros de validação retornam status HTTP e uma propriedade `error`.

## Notificações sonoras e visuais

1. A API grava `pedido_recebido` dentro da transação que cria o pedido e `pedido_pronto` na transação que faz a primeira transição para pronto.
2. A restrição única `(tipo, pedido_id)` evita eventos repetidos por produto ou por repetição da chamada.
3. Cozinha consulta o fluxo de pedidos e eventos; o garçom consulta apenas eventos destinados ao seu apelido. Ambos atualizam a interface sem recarga.
4. Os IDs dos eventos são deduplicados no navegador e usados como referência da fila de áudio. Pedidos que já existiam no carregamento inicial não geram som.
5. A ativação de áudio exige ação explícita do usuário para cumprir as políticas de autoplay. Se o áudio não puder ser inicializado, o aviso visual continua.

## Caixa, quantidades e relatórios

- O carrinho e o gerenciador agrupam produtos equivalentes visualmente; as linhas do backend preservam status e quantidade.
- O caixa aceita pagamento integral ou por quantidade selecionada. Cada operação cria um fechamento histórico com suas próprias linhas e pagamentos.
- Unidades já pagas não podem ser canceladas. Cancelamentos parciais mantêm as unidades restantes ativas.
- Entradas monetárias usam centavos inteiros no cálculo e exibem valores em formato brasileiro.
- O relatório filtra pelo intervalo de um dia em horário PostgreSQL e separa total aplicado, forma de pagamento, recebido e troco.
- A divisão por pessoa é informativa: não cria pagamentos nem substitui o fechamento real.

## Banco e migrations

As alterações de esquema ficam em `database/migrations/NNN_descricao.sql` e são aplicadas em ordem por `npm run db:migrate` (`src/db/migrate.js`). Cada arquivo roda em uma transação e é registrado em `schema_migrations`; um advisory lock impede execuções simultâneas. Todas as migrations são idempotentes, portanto também servem para bases criadas antes deste mecanismo. Faça backup antes de atualizar uma base com dados reais.

`npm run db:seed` carrega `database/seeds/exemplo.sql` (cardápio e mesas de exemplo); pode ser executado mais de uma vez.

## Testes

- `npm test`: testes unitários e testes PostgreSQL ignorados quando `TEST_DATABASE_URL` não está definido.
- `npm run test:db`: todos os testes, incluindo os fluxos PostgreSQL. Use uma base descartável chamada `gm_test` (ou iniciada por `gm_test_`/`gerenciador_mesas_test_`); `docker compose up -d db-test` sobe uma na porta 55432. A suíte aplica as migrations.
