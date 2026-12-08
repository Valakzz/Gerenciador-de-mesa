import { Router } from "express";
import { fileURLToPath } from "node:url";
import { authConfig, HOME_BY_ROLE } from "../config/auth.js";
import { readCookie } from "../lib/cookies.js";
import { requirePage } from "../middleware/auth.js";
import { authenticateAccessToken } from "../services/authService.js";

/** Páginas HTML. Cada tela só abre para os perfis que podem usá-la. */
const router = Router();
const viewsDirectory = fileURLToPath(new URL("../../views/", import.meta.url));

const page = (name) => (_request, response) => response.sendFile(`${viewsDirectory}${name}.html`);

// Raiz: quem já está logado vai para a própria tela; os demais, para o login.
router.get("/", (request, response) => {
    const session = authenticateAccessToken(readCookie(request, authConfig.accessCookie));
    response.redirect(302, session ? HOME_BY_ROLE[session.user.perfil] : "/login");
});

// Públicas
router.get("/login", page("login"));
router.get("/cardapio", page("cardapio"));

// Protegidas
router.get("/garcom", requirePage("garcom"), page("garcom"));
router.get("/cozinha", requirePage("cozinha", "admin"), page("cozinha"));
router.get("/gerenciador", requirePage("admin"), page("gerenciador"));
router.get("/caixa", requirePage("admin"), page("caixa"));
router.get("/estoque", requirePage("admin"), page("estoque"));
router.get("/usuarios", requirePage("admin"), page("usuarios"));

export default router;
