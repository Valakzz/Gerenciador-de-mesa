import { authConfig } from "../config/auth.js";

/** Lê um cookie do cabeçalho `Cookie` sem depender de bibliotecas externas. */
export function readCookie(request, name) {
    const header = request.get?.("Cookie") || request.headers?.cookie || "";
    for (const part of header.split(";")) {
        const separator = part.indexOf("=");
        if (separator < 0) continue;
        if (part.slice(0, separator).trim() !== name) continue;
        try {
            return decodeURIComponent(part.slice(separator + 1).trim());
        } catch {
            return null;
        }
    }
    return null;
}

/**
 * HttpOnly: invisível para o JavaScript da página (um XSS não rouba o token).
 * SameSite=Strict: o navegador não envia o cookie em requisições vindas de outros sites (CSRF).
 */
function baseOptions() {
    return { httpOnly: true, sameSite: "strict", secure: authConfig.secureCookie };
}

export function setAuthCookies(response, { accessToken, refreshToken }) {
    response.cookie(authConfig.accessCookie, accessToken, {
        ...baseOptions(),
        path: "/",
        maxAge: authConfig.accessTtlSeconds * 1000
    });
    response.cookie(authConfig.refreshCookie, refreshToken, {
        ...baseOptions(),
        path: authConfig.refreshCookiePath,
        maxAge: authConfig.refreshTtlMs
    });
}

export function clearAuthCookies(response) {
    response.clearCookie(authConfig.accessCookie, { ...baseOptions(), path: "/" });
    response.clearCookie(authConfig.refreshCookie, { ...baseOptions(), path: authConfig.refreshCookiePath });
}
