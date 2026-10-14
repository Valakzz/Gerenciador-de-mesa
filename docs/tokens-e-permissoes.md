# Tokens e permissões

O sistema usa três tokens Bearer compartilhados por função, configurados no ambiente do servidor. A página solicita o token na primeira chamada à API e o mantém apenas na sessão daquela rota. O botão **Sair** apaga o token daquela tela após confirmação; abrir ou recarregar a rota solicitará um token novamente.

| Variável | Tela/uso | Permissões |
| --- | --- | --- |
| `GARCOM_TOKEN` | Atendimento (`/garcom`) | Consultar mesas e cardápio; criar pedidos vinculados ao apelido informado; alterar quantidade e cancelar itens pendentes. |
| `COZINHA_TOKEN` | Cozinha (`/cozinha`) | Consultar pedidos de preparo e atualizar o andamento dos itens. |
| `ADMIN_TOKEN` | Gerenciador (`/gerenciador`) e caixa (`/caixa`) | Todas as permissões: administrar mesas e pedidos, operar o caixa, consultar fechamentos e relatórios e acessar apelidos dos garçons. |

Configure somente essas três variáveis no ambiente do servidor e mantenha valores longos e diferentes. `CAIXA_TOKEN` e `GERENCIA_TOKEN` deixaram de ser usados: suas funções foram incorporadas ao `ADMIN_TOKEN`. Remova as antigas configurações do ambiente. O servidor valida o token Bearer e determina o papel; valores de papel enviados pelo navegador não são aceitos como identidade.

As telas de garçom e cozinha têm botão **Sair**. O caixa e o gerenciador não o exibem. Os tokens são armazenados em chaves de sessão separadas por rota, portanto sair de uma tela não encerra as outras, mesmo quando se usa o mesmo `ADMIN_TOKEN`.

O apelido do garçom não substitui o token: ele identifica o responsável registrado no pedido, mas a autorização continua sendo feita pelo token da função. Pedidos já existentes antes da migration aparecem como **Não informado**, pois não é possível recuperar retroativamente quem os registrou. O administrador também pode lançar pedidos; eles são atribuídos à identificação **Administração**.

## Atualização do banco

Em uma base existente, aplique `database/garcom-nickname-migration.sql` uma vez. Em uma base nova, use `database/schema.sql`, que já inclui a coluna. A lista de fechamentos e o total histórico recebido em dinheiro usam os registros existentes em `historico_pedidos` e `pagamentos_declarados`.
