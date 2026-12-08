import "./src/config/env.js";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import app from "./src/app.js";
import { database } from "./src/config/database.js";
import { listPendingMigrations } from "./src/db/migrate.js";
import { logger } from "./src/lib/logger.js";
import { getJwtSecret } from "./src/config/auth.js";
import { hasAnyUser } from "./src/services/usuariosService.js";

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const SHUTDOWN_TIMEOUT_MS = 10000;

/** Primeiro IPv4 externo da máquina, para mostrar os endereços de acesso na rede local. */
function descobrirIP() {
    for (const interfaces of Object.values(os.networkInterfaces())) {
        for (const info of interfaces || []) {
            if (info.family === "IPv4" && !info.internal) return info.address;
        }
    }
    return "localhost";
}

export const server = app;

function start() {
    // Sem um segredo forte os JWTs poderiam ser forjados: melhor nem subir.
    try {
        getJwtSecret();
    } catch (error) {
        console.error(`\n✖ ${error.message}\n  Defina JWT_SECRET no arquivo .env (veja .env.example).\n`);
        process.exit(1);
    }

    // No Express 5, erros de listen (ex.: porta ocupada) chegam neste mesmo callback.
    const httpServer = app.listen(PORT, HOST, (error) => {
        if (error) {
            if (error.code === "EADDRINUSE") {
                console.error(`\n✖ A porta ${PORT} já está em uso: o servidor provavelmente já está aberto em outro terminal.\n`
                    + `  Feche o outro (Ctrl+C nele) ou descubra quem usa a porta com: ss -ltnp | grep :${PORT}\n`);
            } else {
                console.error("\n✖ Não foi possível iniciar o servidor:", error.message, "\n");
            }
            process.exit(1);
        }
        const ip = descobrirIP();
        // Saída propositalmente simples: só os endereços de acesso (detalhes com LOG_LEVEL=info).
        console.log("\nGerenciador de Mesas em execução\n");
        for (const [tela, rota] of [["Login", "login"], ["Garçom", "garcom"], ["Cozinha", "cozinha"], ["Gerenciador", "gerenciador"], ["Caixa", "caixa"], ["Estoque", "estoque"], ["Usuários", "usuarios"]]) {
            console.log(`  ${tela.padEnd(12)} http://${ip}:${PORT}/${rota}`);
        }
        console.log("");
        listPendingMigrations(database).then(async (pending) => {
            if (pending.length) {
                console.warn(`⚠ Banco de dados desatualizado: ${pending.length} migration(s) pendente(s). `
                    + "Faça backup e execute \"npm run db:migrate\"; até lá, registrar pedidos vai falhar.\n");
                return;
            }
            if (!await hasAnyUser()) {
                console.warn("⚠ Nenhum usuário cadastrado. Crie o primeiro administrador com: npm run usuario:criar\n");
            }
        }).catch((error) => logger.error({ err: error }, "Não foi possível verificar as migrations do banco"));
    });

    let shuttingDown = false;
    const shutdown = (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info({ signal }, "Encerrando servidor...");
        const forceExit = setTimeout(() => {
            logger.error("Encerramento excedeu o tempo limite; forçando saída");
            process.exit(1);
        }, SHUTDOWN_TIMEOUT_MS);
        forceExit.unref();

        httpServer.close(async () => {
            try {
                await database.end();
                logger.info("Servidor encerrado");
                process.exit(0);
            } catch (error) {
                logger.error({ err: error }, "Falha ao fechar o pool do banco");
                process.exit(1);
            }
        });
        // Conexões SSE ficam abertas indefinidamente; encerra-as para o close() concluir.
        httpServer.closeIdleConnections();
        setTimeout(() => httpServer.closeAllConnections(), 1000).unref();
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    start();
}
