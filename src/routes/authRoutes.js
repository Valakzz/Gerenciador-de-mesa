import { Router } from "express";
import rateLimit from "express-rate-limit";
import { authConfig } from "../config/auth.js";
import * as auth from "../controllers/authController.js";
import { authenticate } from "../middleware/auth.js";

/** Rotas /api/auth: login, renovação do JWT, logout, usuário atual e troca de senha. */
const router = Router();

/** Contra força bruta: conta só os logins que falharam, por IP + usuário digitado. */
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: authConfig.loginFailuresPer15Min,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    keyGenerator: (request) => `${request.ip}|${String(request.body?.usuario || "").trim().toLowerCase().slice(0, 40)}`,
    message: { error: "Muitas tentativas de login. Aguarde 15 minutos e tente novamente." }
});

router.post("/login", loginLimiter, auth.login);
router.post("/refresh", auth.refresh);
router.post("/logout", auth.logout);
router.get("/me", authenticate, auth.me);
router.put("/senha", authenticate, auth.changePassword);

export default router;
