import { Router } from "express";
import { fileURLToPath } from "node:url";

const router = Router();
const viewsDirectory = fileURLToPath(new URL("../../views/", import.meta.url));

router.get("/", (_, response) => response.redirect(302, "/garcom"));
router.get("/cardapio", (_, response) => response.sendFile(`${viewsDirectory}cardapio.html`));
router.get("/gerenciador", (_, response) => response.sendFile(`${viewsDirectory}gerenciador.html`));
router.get("/garcom", (_, response) => response.sendFile(`${viewsDirectory}garcom.html`));
router.get("/cozinha", (_, response) => response.sendFile(`${viewsDirectory}cozinha.html`));
router.get("/caixa", (_, response) => response.sendFile(`${viewsDirectory}caixa.html`));
router.get("/estoque", (_, response) => response.sendFile(`${viewsDirectory}estoque.html`));

export default router;
