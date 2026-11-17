import { database } from "../config/database.js";

/** Verificação de saúde sem autenticação: não expõe detalhes, apenas se o banco responde. */
export async function health(request, response) {
    try {
        await database.query("SELECT 1");
        response.json({ status: "ok" });
    } catch (error) {
        request.log?.error({ err: error }, "Health check falhou");
        response.status(503).json({ status: "indisponivel" });
    }
}
