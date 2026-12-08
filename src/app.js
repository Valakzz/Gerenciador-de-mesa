import "./config/env.js";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { fileURLToPath } from "node:url";
import { logger } from "./lib/logger.js";
import apiRoutes from "./routes/apiRoutes.js";
import webRoutes from "./routes/webRoutes.js";
import { health } from "./controllers/healthController.js";
import { UPLOADS_DIRECTORY, UPLOADS_URL_PREFIX } from "./lib/uploads.js";

const app = express();
const publicDirectory = fileURLToPath(new URL("../public/", import.meta.url));

app.disable("x-powered-by");

app.use(pinoHttp({
    logger,
    genReqId: (request) => request.get("X-Request-Id") || crypto.randomUUID(),
    autoLogging: { ignore: (request) => !request.url.startsWith("/api") || request.url.startsWith("/api/eventos") },
    customLogLevel: (_request, response, error) => {
        if (error || response.statusCode >= 500) return "error";
        // 4xx são respostas esperadas (sessão expirada, validação): só aparecem com LOG_LEVEL=info.
        return "info";
    }
}));

// O sistema roda em HTTP na rede local do restaurante: HSTS e upgrade-insecure-requests
// fariam o navegador exigir HTTPS e quebrariam o acesso. Ative-os se publicar com TLS.
app.use(helmet({
    strictTransportSecurity: false,
    contentSecurityPolicy: {
        directives: {
            upgradeInsecureRequests: null,
            "script-src": ["'self'"],
            "script-src-attr": ["'none'"],
            "connect-src": ["'self'"],
            "img-src": ["'self'", "data:"]
        }
    }
}));

app.use(express.json({ limit: "64kb" }));
app.use((_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
});

app.get("/health", health);
app.use(express.static(publicDirectory));
// Fotos dos produtos: nomes únicos, então podem ficar em cache por bastante tempo.
app.use(UPLOADS_URL_PREFIX, express.static(UPLOADS_DIRECTORY, {
    fallthrough: false,
    index: false,
    dotfiles: "deny",
    setHeaders: (response) => {
        response.setHeader("Cache-Control", "public, max-age=604800, immutable");
        response.setHeader("X-Content-Type-Options", "nosniff");
    }
}));
app.use(webRoutes);
app.use("/api", apiRoutes);

// Erros do próprio Express (ex.: JSON malformado) também respondem em JSON.
app.use((error, request, response, _next) => {
    const status = Number.isInteger(error.status) && error.status >= 400 ? error.status : 500;
    if (status >= 500) request.log?.error({ err: error }, "Erro inesperado");
    response.status(status).json({
        error: status === 400 && error.type === "entity.parse.failed"
            ? "Corpo da requisição não é um JSON válido"
            : status >= 500 ? "Erro interno do servidor" : error.message
    });
});

export default app;
