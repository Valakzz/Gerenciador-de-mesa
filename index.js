import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import app from "./src/app.js";
import { database } from "./src/config/database.js";
import { listPendingMigrations } from "./src/db/migrate.js";
import { logger } from "./src/lib/logger.js";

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
    const httpServer = app.listen(PORT, HOST, () => {
        const ip = descobrirIP();
        // Saída propositalmente simples: só os endereços de acesso (detalhes com LOG_LEVEL=info).
        console.log("\nGerenciador de Mesas em execução\n");
        for (const [tela, rota] of [["Garçom", "garcom"], ["Cozinha", "cozinha"], ["Gerenciador", "gerenciador"], ["Caixa", "caixa"], ["Estoque", "estoque"]]) {
            console.log(`  ${tela.padEnd(12)} http://${ip}:${PORT}/${rota}`);
        }
        console.log("");
        listPendingMigrations(database).then((pending) => {
            if (pending.length) {
                console.warn(`⚠ Banco de dados desatualizado: ${pending.length} migration(s) pendente(s). `
                    + "Faça backup e execute \"npm run db:migrate\"; até lá, registrar pedidos vai falhar.\n");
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
