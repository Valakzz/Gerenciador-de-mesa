import { createHash, randomBytes } from "node:crypto";
import { authConfig, HOME_BY_ROLE } from "../config/auth.js";
import { httpError } from "../lib/errors.js";
import { signAccessToken, verifyAccessToken } from "../lib/jwt.js";
import { getDummyHash, hashPassword, needsRehash, verifyPassword } from "../lib/password.js";
import { validateNewPassword } from "../lib/userValidators.js";
import * as sessoes from "../repositories/sessoesRepository.js";
import * as usuarios from "../repositories/usuariosRepository.js";

/**
 * Regras de autenticação: login, renovação (refresh), logout e troca de senha.
 * Quem lida com cookies e HTTP é o authController; aqui só entram e saem dados.
 */

const INVALID_LOGIN = "Usuário ou senha inválidos";

function hashToken(token) {
    return createHash("sha256").update(token).digest("hex");
}

function newRefreshToken() {
    return randomBytes(32).toString("base64url");
}

/** Dados do usuário que podem ir para o navegador. */
export function toPublicUser(user) {
    return {
        id: Number(user.id),
        usuario: user.usuario,
        nome: user.nome,
        perfil: user.perfil,
        inicio: HOME_BY_ROLE[user.perfil]
    };
}

function issueAccessToken(user, sessionId) {
    return signAccessToken({
        userId: user.id,
        sessionId,
        perfil: user.perfil,
        nome: user.nome,
        usuario: user.usuario
    });
}

export async function login({ usuario, senha, ip, userAgent }) {
    if (typeof usuario !== "string" || typeof senha !== "string" || !usuario.trim() || !senha) {
        throw httpError("Informe usuário e senha", 400);
    }
    if (senha.length > 200) throw httpError(INVALID_LOGIN, 401);

    const user = await usuarios.findByUsuarioWithHash(usuario.trim().toLowerCase());
    // Mesmo sem usuário, calcula um hash: a resposta leva o mesmo tempo e não revela quem existe.
    const valid = await verifyPassword(senha, user?.senha_hash || await getDummyHash());
    if (!user || !valid || !user.ativo) throw httpError(INVALID_LOGIN, 401);

    if (needsRehash(user.senha_hash)) {
        await usuarios.updatePasswordHash(user.id, await hashPassword(senha));
    }

    const refreshToken = newRefreshToken();
    const sessionId = await sessoes.insert({
        tokenHash: hashToken(refreshToken),
        usuarioId: user.id,
        expiraEm: new Date(Date.now() + authConfig.refreshTtlMs),
        ip: ip ? String(ip).slice(0, 64) : null,
        userAgent: userAgent ? String(userAgent).slice(0, 255) : null
    });
    await usuarios.markLogin(user.id);
    // Faxina barata: aproveita o login para apagar sessões vencidas.
    sessoes.deleteExpired().catch(() => {});

    return { accessToken: issueAccessToken(user, sessionId), refreshToken, user: toPublicUser(user) };
}

/**
 * Troca um refresh token válido por um novo par (JWT + refresh). O refresh antigo
 * deixa de valer na hora; usuário desativado ou sessão apagada não renova.
 */
export async function refresh(refreshToken) {
    if (typeof refreshToken !== "string" || refreshToken.length < 20 || refreshToken.length > 100) return null;
    const nextRefreshToken = newRefreshToken();
    const session = await sessoes.rotate(hashToken(refreshToken), hashToken(nextRefreshToken));
    if (!session) return null;
    if (!session.ativo) {
        await sessoes.deleteById(session.sessao_id);
        return null;
    }
    return {
        accessToken: issueAccessToken(session, session.sessao_id),
        refreshToken: nextRefreshToken,
        user: toPublicUser(session)
    };
}

/** Valida o JWT (sem ir ao banco). Retorna `{ user, sessionId }` ou null. */
export function authenticateAccessToken(accessToken) {
    const payload = verifyAccessToken(accessToken);
    if (!payload) return null;
    return {
        sessionId: payload.sid,
        user: toPublicUser({ id: payload.sub, usuario: payload.usuario, nome: payload.nome, perfil: payload.perfil })
    };
}

/** Encerra a sessão: pelo refresh token (se houver) e pelo id gravado no JWT. */
export async function logout({ refreshToken, sessionId }) {
    if (typeof refreshToken === "string" && refreshToken) await sessoes.deleteByTokenHash(hashToken(refreshToken));
    if (sessionId) await sessoes.deleteById(sessionId);
}

/** Troca a própria senha e encerra as outras sessões do usuário (mantém a atual). */
export async function changeOwnPassword({ userId, sessionId, senhaAtual, novaSenha }) {
    const storedHash = await usuarios.findHashById(userId);
    if (typeof senhaAtual !== "string" || !await verifyPassword(senhaAtual, storedHash)) {
        throw httpError("A senha atual está incorreta", 400);
    }
    validateNewPassword(novaSenha);
    if (novaSenha === senhaAtual) throw httpError("A nova senha deve ser diferente da atual", 400);
    await usuarios.updatePasswordHash(userId, await hashPassword(novaSenha));
    await sessoes.deleteByUsuario(userId, { exceptSessionId: sessionId || null });
}
