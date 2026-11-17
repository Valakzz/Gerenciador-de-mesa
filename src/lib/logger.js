import pino from "pino";

const isTest = process.env.NODE_ENV === "test";

/**
 * Logger estruturado (JSON). Por padrão só registra avisos e erros, para manter o
 * terminal limpo. Para ver cada requisição, inicie com LOG_LEVEL=info (ou debug).
 */
export const logger = pino({
    level: process.env.LOG_LEVEL || (isTest ? "error" : "warn"),
    redact: {
        paths: ["req.headers.authorization", "req.headers.cookie"],
        censor: "[redacted]"
    }
});
