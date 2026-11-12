import { Router } from "express";
import { authenticate, allowRoles } from "../middleware/auth.js";
import {
    criarMesa,
    listarMesas,
    marcarContaImpressa,
    atualizarMesa,
    deletarMesa,
    criarPedido,
    listarPedidos,
    listarMeusPedidos,
    atualizarPedido,
    deletarPedido,
    fecharConta,
    listarContasAbertas,
    detalharConta,
    listarRelatorioCaixa,
    listarPedidosAtivos,
    listarNotificacoesPedidos,
    getCategorias,
    getFood,
    getFoodById
} from "../controllers/restaurantController.js";
import {
    listarEstoque,
    criarItemEstoque,
    atualizarItemEstoque,
    movimentarEstoque,
    listarMovimentacoesEstoque,
    inativarItemEstoque
} from "../controllers/stockController.js";

const router = Router();
const operationalRoles = ["garcom", "cozinha", "admin"];
const orderRoles = ["garcom", "cozinha", "admin"];

router.get("/food", authenticate, allowRoles(...operationalRoles), getFood);
router.get("/food/:id", authenticate, allowRoles(...operationalRoles), getFoodById);
router.get("/categorias", authenticate, allowRoles(...operationalRoles), getCategorias);

router.get("/mesas", authenticate, allowRoles(...operationalRoles), listarMesas);
router.post("/mesas", authenticate, allowRoles("admin"), criarMesa);
router.post("/mesas/:id/impressao", authenticate, allowRoles("admin"), marcarContaImpressa);
router.put("/mesas/:id", authenticate, allowRoles("admin"), atualizarMesa);
router.delete("/mesas/:id", authenticate, allowRoles("admin"), deletarMesa);

router.post("/pedidos", authenticate, allowRoles("garcom", "admin"), criarPedido);
router.get("/pedidos/meus", authenticate, allowRoles("garcom"), listarMeusPedidos);
router.get("/pedidos/ativos", authenticate, allowRoles("cozinha", "admin"), listarPedidosAtivos);
router.get("/pedidos/notificacoes", authenticate, allowRoles("garcom", "cozinha", "admin"), listarNotificacoesPedidos);
router.get("/pedidos/:mesaId", authenticate, allowRoles(...orderRoles), listarPedidos);
router.put("/pedidos/:id", authenticate, allowRoles("garcom", "cozinha", "admin"), atualizarPedido);
router.delete("/pedidos/:id", authenticate, allowRoles("garcom", "admin"), deletarPedido);
router.get("/caixa/contas", authenticate, allowRoles("admin"), listarContasAbertas);
router.get("/caixa/contas/:mesaId", authenticate, allowRoles("admin"), detalharConta);
router.get("/caixa/relatorio", authenticate, allowRoles("admin"), listarRelatorioCaixa);
router.post("/pedidos/fechar", authenticate, allowRoles("admin"), fecharConta);

router.get("/estoque", authenticate, allowRoles("admin"), listarEstoque);
router.post("/estoque", authenticate, allowRoles("admin"), criarItemEstoque);
router.get("/estoque/:id/movimentacoes", authenticate, allowRoles("admin"), listarMovimentacoesEstoque);
router.post("/estoque/:id/movimentacoes", authenticate, allowRoles("admin"), movimentarEstoque);
router.put("/estoque/:id", authenticate, allowRoles("admin"), atualizarItemEstoque);
router.post("/estoque/:id/inativar", authenticate, allowRoles("admin"), inativarItemEstoque);

export default router;
