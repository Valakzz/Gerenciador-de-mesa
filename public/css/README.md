# CSS: onde fica cada coisa

O CSS está em três camadas. Cada tela carrega as camadas nesta ordem, e **a tela sempre vem por último**:

```
tokens → base → componentes → tela
```

Quanto mais para a direita, mais específico. Assim, uma regra da tela pode ajustar um componente sem `!important`.

## Pastas

```
public/css/
├── base/
│   ├── tokens.css        # Variáveis: cores, raios, sombras, fontes. ÚNICO lugar com valores de cor.
│   └── base.css          # Reset e aparência padrão dos elementos HTML (body, campos, botões, foco).
├── components/           # Peças usadas em mais de uma tela. Um arquivo por peça.
│   ├── admin-layout.css      # Estrutura das telas de administração (caixa, estoque, usuários)
│   ├── app-header.css        # Cores do cabeçalho escuro (.app-header)
│   ├── buttons.css           # .primary, .secondary, .danger, .btn-primary, .btn-success
│   ├── cards.css             # .card, .panel, .notice, .empty
│   ├── badges.css            # .badge (status de pedido), .status, .observacao
│   ├── toasts.css            # Avisos flutuantes (js/core/notifications.js)
│   ├── user-menu.css         # Nome do usuário e botão Sair no cabeçalho
│   ├── account-split.css     # Divisão da conta
│   ├── manager-cashier.css   # Fechamento de conta dentro do gerenciador
│   └── receipt.css           # Recibo impresso (80 mm)
└── pages/                # Um arquivo por tela (o nome é o da rota)
    ├── login.css, cardapio.css   # Páginas independentes: carregam só tokens + o próprio arquivo
    ├── caixa.css, estoque.css, usuarios.css, garcom.css, cozinha.css
    └── gerenciador/              # Tela grande, dividida por área
        ├── layout.css            # Cabeçalho, container, rolagem, versão de celular
        ├── cardapio.css          # Cardápio lateral
        ├── painel.css            # Painel da mesa: pedidos, rascunho, transferência, total
        └── mapa.css              # Grade e mapa de mesas
```

## Onde colocar uma regra nova

| Quero mudar…                                                  | Arquivo                          |
| ------------------------------------------------------------- | -------------------------------- |
| Uma cor, sombra, raio ou fonte do sistema inteiro             | `base/tokens.css`                |
| Como todo `input`, `select`, `button` ou `body` se parece     | `base/base.css`                  |
| Um tipo de botão, cartão, selo ou aviso usado em várias telas | o arquivo certo em `components/` |
| Algo que só existe em uma tela                                | `pages/<tela>.css`               |
| Algo do gerenciador                                           | `pages/gerenciador/<área>.css`   |

Regras práticas:

- **Cor nunca é escrita direto.** Use `var(--t-...)`. Se faltar uma cor, crie a variável em `tokens.css`.
  - `--t-*`: tema geral (texto, fundo, linhas, marca, sucesso, aviso, perigo).
  - `--estado-*`: cor de cada estado de mesa (livre, ocupada, inativa, conta).
  - `--m-*`: cores do mapa de mesas.
- **Componente usa classe genérica** (`.primary`, `.card`, `.badge`), nunca uma classe de tela. Se o
  componente precisar de um ajuste numa tela só, o ajuste vai no CSS da tela.
- **Componente cuida da aparência, a tela cuida do layout.** Por exemplo, `app-header.css` só tem as
  cores do cabeçalho; altura, espaçamento e a versão de celular ficam em quem o usa.
- **Versão de celular junto da regra.** Coloque o `@media` no mesmo arquivo da regra que ele ajusta,
  de preferência numa seção "Telas menores" no fim do arquivo.
- **Um assunto por seção**, com um título `/* ===== Assunto ===== */`.

## Criar uma tela nova

1. Crie `pages/<tela>.css` com um comentário no topo dizendo qual rota ele atende.
2. No HTML, copie o bloco de `<link>` de uma tela parecida (por exemplo `views/usuarios.html`) e troque
   só a última linha pelo CSS novo.
3. Use primeiro o que já existe: `class="app-header"` no cabeçalho, `.panel`/`.card` para caixas,
   `.primary`/`.secondary`/`.danger` para botões, `.badge` para status.
4. Se algo novo aparecer em duas telas ou mais, mova para um arquivo novo em `components/` e inclua
   esse arquivo nas duas telas, antes do CSS da tela.
