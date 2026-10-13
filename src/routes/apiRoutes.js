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
    listarPedidosAtivos,
    getCategorias,
    getFood,
    getFoodById
} from "../controllers/restaurantController.js";

const router = Router();
const operationalRoles = ["garcom", "cozinha", "caixa", "admin", "gerencia"];
const orderRoles = ["garcom", "cozinha", "admin", "gerencia"];

router.get("/food", authenticate, allowRoles(...operationalRoles), getFood);
router.get("/food/:id", authenticate, allowRoles(...operationalRoles), getFoodById);
router.get("/categorias", authenticate, allowRoles(...operationalRoles), getCategorias);

router.get("/mesas", authenticate, allowRoles(...operationalRoles), listarMesas);
router.post("/mesas", authenticate, allowRoles("admin", "gerencia"), criarMesa);
router.put("/mesas/:id", authenticate, allowRoles("admin", "gerencia"), atualizarMesa);
router.delete("/mesas/:id", authenticate, allowRoles("admin", "gerencia"), deletarMesa);

router.post("/pedidos", authenticate, allowRoles("garcom"), criarPedido);
router.get("/pedidos/ativos", authenticate, allowRoles(...orderRoles), listarPedidosAtivos);
router.get("/pedidos/:mesaId", authenticate, allowRoles(...orderRoles), listarPedidos);
router.put("/pedidos/:id", authenticate, allowRoles("garcom", "cozinha", "admin", "gerencia"), atualizarPedido);
router.delete("/pedidos/:id", authenticate, allowRoles("garcom"), deletarPedido);
router.get("/caixa/contas", authenticate, allowRoles("caixa", "admin", "gerencia"), listarContasAbertas);
router.get("/caixa/contas/:mesaId", authenticate, allowRoles("caixa", "admin", "gerencia"), detalharConta);
router.post("/pedidos/fechar", authenticate, allowRoles("caixa", "admin", "gerencia"), fecharConta);

export default router;
