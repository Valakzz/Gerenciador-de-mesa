import express, { Router } from "express";
import rateLimit from "express-rate-limit";
import { publishChange } from "../lib/events.js";
import { authenticate, allowRoles, rejectCrossSite } from "../middleware/auth.js";
import authRoutes from "./authRoutes.js";
import * as usuarios from "../controllers/usuariosController.js";
import * as menu from "../controllers/menuController.js";
import * as mesas from "../controllers/mesasController.js";
import * as pedidos from "../controllers/pedidosController.js";
import * as caixa from "../controllers/caixaController.js";
import * as estoque from "../controllers/estoqueController.js";
import { streamEventos } from "../controllers/eventosController.js";

const router = Router();

const ALL_ROLES = ["garcom", "cozinha", "admin"];
const ORDER_SCOPES = ["mesas", "pedidos", "caixa"];

/** Limite geral por IP, para conter abusos sem atrapalhar a operação normal do salão. */
router.use(rateLimit({
    windowMs: 60 * 1000,
    limit: Number(process.env.RATE_LIMIT_PER_MINUTE || 1000),
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Muitas requisições. Aguarde alguns instantes e tente novamente." }
}));

/** Escritas vindas de outro site são recusadas antes de qualquer outra coisa (CSRF). */
router.use(rejectCrossSite);

/** Após uma alteração bem-sucedida, avisa as telas conectadas (SSE) sobre o que mudou. */
function notify(...scopes) {
    return (_request, response, next) => {
        response.on("finish", () => {
            if (response.statusCode < 400) publishChange(scopes);
        });
        next();
    };
}

/** Cardápio público para os clientes (só leitura, sem token). */
router.get("/publico/cardapio", menu.cardapioPublico);

/** Login, refresh, logout e usuário atual (o login tem limite próprio contra força bruta). */
router.use("/auth", authRoutes);

router.use(authenticate);

router.get("/eventos", allowRoles(...ALL_ROLES), streamEventos);

router.get("/usuarios", allowRoles("admin"), usuarios.listarUsuarios);
router.post("/usuarios", allowRoles("admin"), usuarios.criarUsuario);
router.put("/usuarios/:id", allowRoles("admin"), usuarios.atualizarUsuario);
router.put("/usuarios/:id/senha", allowRoles("admin"), usuarios.redefinirSenha);

router.get("/food", allowRoles(...ALL_ROLES), menu.listarComidas);
router.get("/food/:id", allowRoles(...ALL_ROLES), menu.detalharComida);
router.get("/categorias", allowRoles(...ALL_ROLES), menu.listarCategorias);
router.post("/categorias", allowRoles("admin"), notify("estoque", "cardapio"), menu.criarCategoria);

router.get("/mesas", allowRoles(...ALL_ROLES), mesas.listarMesas);
router.get("/mesas/desativadas", allowRoles("admin"), mesas.listarMesasDesativadas);
router.post("/mesas", allowRoles("admin"), notify("mesas"), mesas.criarMesa);
router.post("/mesas/:id/impressao", allowRoles("admin"), notify("mesas"), mesas.marcarContaImpressa);
router.post("/mesas/:id/transferir", allowRoles("admin"), notify(...ORDER_SCOPES), pedidos.transferirItens);
router.put("/mesas/:id", allowRoles("admin"), notify("mesas"), mesas.atualizarMesa);
router.put("/mesas/:id/layout", allowRoles("admin"), notify("mesas"), mesas.atualizarLayoutMesa);
router.put("/mesas/:id/ativa", allowRoles("admin"), notify("mesas"), mesas.alterarAtivacaoMesa);
router.put("/mesas/areas/:area", allowRoles("admin"), notify("mesas"), mesas.alterarAberturaArea);
router.delete("/mesas/:id", allowRoles("admin"), notify("mesas"), mesas.deletarMesa);

router.post("/pedidos", allowRoles("garcom", "admin"), notify(...ORDER_SCOPES), pedidos.criarPedido);
router.post("/pedidos/fechar", allowRoles("admin"), notify(...ORDER_SCOPES), caixa.fecharConta);
router.get("/pedidos/meus", allowRoles("garcom"), pedidos.listarMeusPedidos);
router.get("/pedidos/ativos", allowRoles("cozinha", "admin"), pedidos.listarPedidosAtivos);
router.get("/pedidos/resumo-dia", allowRoles("cozinha", "admin"), pedidos.resumoPedidosDoDia);
router.get("/pedidos/notificacoes", allowRoles(...ALL_ROLES), pedidos.listarNotificacoesPedidos);
router.get("/pedidos/:mesaId", allowRoles(...ALL_ROLES), pedidos.listarPedidosDaMesa);
router.put("/pedidos/:id", allowRoles(...ALL_ROLES), notify(...ORDER_SCOPES), pedidos.atualizarItemPedido);
router.delete("/pedidos/:id", allowRoles("garcom", "admin"), notify(...ORDER_SCOPES), pedidos.cancelarItemPedido);

router.get("/caixa/contas", allowRoles("admin"), caixa.listarContasAbertas);
router.get("/caixa/contas/:mesaId", allowRoles("admin"), caixa.detalharConta);
router.get("/caixa/relatorio", allowRoles("admin"), caixa.relatorioCaixa);

router.get("/estoque", allowRoles("admin"), estoque.listarEstoque);
router.post("/estoque", allowRoles("admin"), notify("estoque", "cardapio"), estoque.criarItemEstoque);
router.get("/estoque/:id/movimentacoes", allowRoles("admin"), estoque.listarMovimentacoesEstoque);
router.post("/estoque/:id/movimentacoes", allowRoles("admin"), notify("estoque"), estoque.movimentarEstoque);
router.put("/estoque/:id", allowRoles("admin"), notify("estoque", "cardapio"), estoque.atualizarItemEstoque);
router.post("/estoque/:id/inativar", allowRoles("admin"), notify("estoque", "cardapio"), estoque.inativarItemEstoque);
router.put("/estoque/:id/foto", allowRoles("admin"),
    express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "5mb" }),
    notify("estoque", "cardapio"), estoque.enviarFotoProduto);
router.delete("/estoque/:id/foto", allowRoles("admin"), notify("estoque", "cardapio"), estoque.removerFotoProduto);

router.use((_request, response) => {
    response.status(404).json({ error: "Rota da API não encontrada" });
});

export default router;
