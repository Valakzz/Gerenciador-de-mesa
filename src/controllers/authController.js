import { authConfig } from "../config/auth.js";
import { clearAuthCookies, readCookie, setAuthCookies } from "../lib/cookies.js";
import { handle } from "../lib/http.js";
import * as auth from "../services/authService.js";

export const login = handle("Não foi possível entrar", async (request, response) => {
    const result = await auth.login({
        usuario: request.body?.usuario,
        senha: request.body?.senha,
        ip: request.ip,
        userAgent: request.get("User-Agent")
    });
    setAuthCookies(response, result);
    response.json({ usuario: result.user });
});

export const refresh = handle("Não foi possível renovar a sessão", async (request, response) => {
    const result = await auth.refresh(readCookie(request, authConfig.refreshCookie));
    if (!result) {
        clearAuthCookies(response);
        return response.status(401).json({ error: "Sessão expirada. Entre novamente.", code: "nao_autenticado" });
    }
    setAuthCookies(response, result);
    return response.json({ usuario: result.user });
});

export const logout = handle("Não foi possível sair", async (request, response) => {
    const session = auth.authenticateAccessToken(readCookie(request, authConfig.accessCookie));
    await auth.logout({
        refreshToken: readCookie(request, authConfig.refreshCookie),
        sessionId: session?.sessionId
    });
    clearAuthCookies(response);
    response.status(204).end();
});

export function me(request, response) {
    response.json({ usuario: request.auth.user });
}

export const changePassword = handle("Não foi possível trocar a senha", async (request, response) => {
    await auth.changeOwnPassword({
        userId: request.auth.user.id,
        sessionId: request.auth.sessionId,
        senhaAtual: request.body?.senha_atual,
        novaSenha: request.body?.nova_senha
    });
    response.status(204).end();
});
