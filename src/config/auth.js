import "./env.js";

/**
 * Configuração do login (JWT + refresh token).
 *
 * - Access token: JWT assinado com HS256 e JWT_SECRET, válido por poucos minutos.
 *   Vai num cookie HttpOnly, então o JavaScript da página não consegue lê-lo.
 * - Refresh token: valor aleatório opaco, guardado só como hash na tabela `sessoes`.
 *   Serve para emitir novos JWTs e é trocado a cada uso (rotação). Apagar a sessão
 *   no banco (logout, senha trocada, usuário desativado) corta o acesso.
 */

function positiveNumber(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const ROLES = Object.freeze(["garcom", "cozinha", "admin"]);

/** Tela inicial de cada perfil depois do login. */
export const HOME_BY_ROLE = Object.freeze({
    garcom: "/garcom",
    cozinha: "/cozinha",
    admin: "/gerenciador"
});

export const authConfig = Object.freeze({
    accessCookie: "gm_access",
    refreshCookie: "gm_refresh",
    // O refresh token só é enviado para as rotas de autenticação.
    refreshCookiePath: "/api/auth",
    jwtAlgorithm: "HS256",
    jwtIssuer: "gerenciador-de-mesas",
    accessTtlSeconds: positiveNumber(process.env.ACCESS_TOKEN_MINUTES, 10) * 60,
    // Duração da sessão: o turno inteiro sem precisar entrar de novo.
    refreshTtlMs: positiveNumber(process.env.SESSION_TTL_HOURS, 12) * 60 * 60 * 1000,
    // Só envia os cookies por HTTPS. Desligado por padrão porque o sistema roda em HTTP na rede local.
    secureCookie: process.env.SESSION_COOKIE_SECURE === "true",
    minPasswordLength: 8,
    // Tentativas de login erradas por IP + usuário a cada 15 minutos.
    loginFailuresPer15Min: positiveNumber(process.env.LOGIN_FAILURES_PER_15_MIN, 10)
});

const MIN_SECRET_LENGTH = 32;

/** Segredo de assinatura dos JWTs. Lido na hora do uso para os testes poderem defini-lo. */
export function getJwtSecret() {
    const secret = process.env.JWT_SECRET || "";
    if (secret.length < MIN_SECRET_LENGTH) {
        throw new Error(`JWT_SECRET ausente ou curto demais (mínimo ${MIN_SECRET_LENGTH} caracteres). `
            + "Gere um com: node -e \"console.log(require('node:crypto').randomBytes(48).toString('base64url'))\"");
    }
    return secret;
}
