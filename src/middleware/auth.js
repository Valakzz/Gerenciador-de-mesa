import { authConfig, HOME_BY_ROLE } from "../config/auth.js";
import { readCookie } from "../lib/cookies.js";
import { authenticateAccessToken } from "../services/authService.js";

/**
 * Middlewares de autenticação/autorização.
 * A identidade vem só do JWT assinado pelo servidor: nada que o navegador mande
 * (perfil, apelido...) é aceito como identidade.
 */

function readSession(request) {
    return authenticateAccessToken(readCookie(request, authConfig.accessCookie));
}

/** API: exige JWT válido. Sem ele, 401 — o navegador tenta /api/auth/refresh e repete. */
export function authenticate(request, response, next) {
    const session = readSession(request);
    if (!session) {
        return response.status(401).json({ error: "Sessão expirada ou inexistente. Entre novamente.", code: "nao_autenticado" });
    }
    request.auth = { role: session.user.perfil, user: session.user, sessionId: session.sessionId };
    return next();
}

export function allowRoles(...roles) {
    return (request, response, next) => {
        if (!request.auth || !roles.includes(request.auth.role)) {
            return response.status(403).json({ error: "Permissão insuficiente" });
        }
        return next();
    };
}

/**
 * Páginas: sem sessão vai para /login (que tenta renovar sozinho e volta);
 * com perfil errado vai para a tela inicial do próprio perfil.
 */
export function requirePage(...roles) {
    return (request, response, next) => {
        const session = readSession(request);
        if (!session) {
            return response.redirect(302, `/login?next=${encodeURIComponent(request.originalUrl)}`);
        }
        if (!roles.includes(session.user.perfil)) {
            return response.redirect(302, HOME_BY_ROLE[session.user.perfil]);
        }
        request.auth = { role: session.user.perfil, user: session.user, sessionId: session.sessionId };
        return next();
    };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Defesa extra contra CSRF (além do SameSite=Strict): recusa escrita vinda de outra origem.
 * Navegadores sempre mandam Origin em POST/PUT/DELETE via fetch; ferramentas como curl não
 * mandam, mas também não carregam os cookies da vítima.
 */
export function rejectCrossSite(request, response, next) {
    if (SAFE_METHODS.has(request.method)) return next();
    if (request.get("Sec-Fetch-Site") === "cross-site") {
        return response.status(403).json({ error: "Requisição de outra origem recusada" });
    }
    const origin = request.get("Origin");
    if (origin) {
        let host = null;
        try { host = new URL(origin).host; } catch { host = null; }
        if (host !== request.get("Host")) {
            return response.status(403).json({ error: "Requisição de outra origem recusada" });
        }
    }
    return next();
}
