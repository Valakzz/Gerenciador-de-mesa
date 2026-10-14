import { Router } from "express";
import { authenticate, allowRoles } from "../middleware/auth.js";
import {
    criarMesa,
    listarMesas,
    atualizarMesa,
    deletarMesa,
    criarPedido,
    listarPedidos,
    atualizarPedido,
    deletarPedido,
    fecharConta,
    listarContasAbertas,
    detalharConta,
    listarRelatorioCaixa,
    listarPedidosAtivos,
    getCategorias,
    getFood,
    getFoodById
} from "../controllers/restaurantController.js";

const router = Router();
const operationalRoles = ["garcom", "cozinha", "admin"];
const orderRoles = ["garcom", "cozinha", "admin"];

router.get("/food", authenticate, allowRoles(...operationalRoles), getFood);
router.get("/food/:id", authenticate, allowRoles(...operationalRoles), getFoodById);
router.get("/categorias", authenticate, allowRoles(...operationalRoles), getCategorias);

router.get("/mesas", authenticate, allowRoles(...operationalRoles), listarMesas);
router.post("/mesas", authenticate, allowRoles("admin"), criarMesa);
router.put("/mesas/:id", authenticate, allowRoles("admin"), atualizarMesa);
router.delete("/mesas/:id", authenticate, allowRoles("admin"), deletarMesa);

router.post("/pedidos", authenticate, allowRoles("garcom", "admin"), criarPedido);
router.get("/pedidos/ativos", authenticate, allowRoles(...orderRoles), listarPedidosAtivos);
router.get("/pedidos/:mesaId", authenticate, allowRoles(...orderRoles), listarPedidos);
router.put("/pedidos/:id", authenticate, allowRoles("garcom", "cozinha", "admin"), atualizarPedido);
router.delete("/pedidos/:id", authenticate, allowRoles("garcom", "admin"), deletarPedido);
router.get("/caixa/contas", authenticate, allowRoles("admin"), listarContasAbertas);
router.get("/caixa/contas/:mesaId", authenticate, allowRoles("admin"), detalharConta);
router.get("/caixa/relatorio", authenticate, allowRoles("admin"), listarRelatorioCaixa);
router.post("/pedidos/fechar", authenticate, allowRoles("admin"), fecharConta);

export default router;
