# Tokens e permissões

O sistema usa três tokens Bearer compartilhados por função, configurados no ambiente do servidor. A página abre uma janela de login na primeira chamada à API (no atendimento, pedindo também o apelido do garçom) e mantém o token apenas na sessão daquela rota. Se o token for recusado (401), a janela é exibida novamente; nas telas administrativas, o mesmo ocorre quando o token não tem perfil de administrador (403). O botão **Sair** apaga o token daquela tela após confirmação; abrir ou recarregar a rota solicitará um token novamente.

| Variável | Tela/uso | Permissões |
| --- | --- | --- |
| `GARCOM_TOKEN` | Atendimento (`/garcom`) | Consultar mesas e cardápio; criar pedidos vinculados ao apelido da sessão; consultar "Meus pedidos" (incluindo pedidos abertos lançados pela Administração); confirmar pedidos próprios prontos e pedidos prontos da Administração sem restrição de apelido; alterar quantidade e cancelar itens permitidos. |
| `COZINHA_TOKEN` | Cozinha (`/cozinha`) | Consultar pedidos de preparo e atualizar itens para "Em preparo" ou "Pronto". Não pode confirmar entregas. |
| `ADMIN_TOKEN` | Gerenciador (`/gerenciador`), caixa (`/caixa`) e estoque (`/estoque`) | Todas as permissões administrativas: administrar mesas e pedidos, calcular divisão informativa da conta, operar o caixa, consultar fechamentos e relatórios e acessar apelidos dos garçons. |

Configure somente essas três variáveis no ambiente do servidor e mantenha valores longos e diferentes. `CAIXA_TOKEN` e `GERENCIA_TOKEN` deixaram de ser usados: suas funções foram incorporadas ao `ADMIN_TOKEN`. Remova as antigas configurações do ambiente. O servidor valida o token Bearer e determina o papel; valores de papel enviados pelo navegador não são aceitos como identidade.

As telas de garçom e cozinha têm botão **Sair**. O caixa e o gerenciador não o exibem. Os tokens são armazenados em chaves de sessão separadas por rota, portanto sair de uma tela não encerra as outras, mesmo quando se usa o mesmo `ADMIN_TOKEN`.

O apelido do garçom é mantido na sessão da tela de atendimento, enviado em `X-Waiter-Nickname` e comparado no backend com o responsável persistido no pedido antes de listar ou confirmar entregas. O token continua determinando o papel autorizado. Como `GARCOM_TOKEN` é compartilhado por todos os garçons e não existe cadastro individual de usuários, o apelido identifica a sessão operacional, mas não é uma credencial individual resistente a falsificação por outro portador do mesmo token. Para autenticação individual forte, será necessário cadastrar credenciais/sessões por garçom. Pedidos já existentes antes da migration aparecem como **Não informado**, pois não é possível recuperar retroativamente quem os registrou. O administrador também pode lançar pedidos; eles são atribuídos à identificação **Administração**.

A tela "Meus pedidos" atualiza automaticamente e mostra um aviso quando um pedido do garçom conectado ou da Administração passa a pronto. Pedidos da Administração podem ser entregues por qualquer garçom autenticado, sem comparação de apelido; para pedidos criados por garçons, a confirmação continua restrita ao apelido responsável. Em ambos os casos, somente itens marcados como "Pronto" podem ser confirmados como entregues. O caixa/gerenciador também mostra o status de preparo desses itens. A divisão por 1 a 6 pessoas é somente um cálculo de valores no caixa/gerenciador; não cria pagamentos nem fecha a conta.

## Atualização do banco

O mapa do gerenciador calcula o estado pelas contas abertas: cinza para mesa livre, verde para atendimento normal, amarelo após 30 minutos sem novo pedido e vermelho para impressão ou fechamento parcial, com vermelho tendo prioridade. O horário do último pedido vem do banco, portanto o alerta permanece consistente após recargas e em outros dispositivos.

Em qualquer base (nova ou existente), execute `npm run db:migrate`: as migrations pendentes são aplicadas em ordem e registradas em `schema_migrations`. A última impressão permanece registrada durante o atendimento e é apagada quando a mesa fica livre; fechamentos parciais são derivados dos itens já vinculados ao histórico. O valor recebido e o troco são persistidos junto ao pagamento em dinheiro; o valor registrado como pagamento continua sendo apenas o valor efetivamente aplicado à conta.
