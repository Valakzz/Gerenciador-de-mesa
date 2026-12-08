import jwt from "jsonwebtoken";
import { authConfig, getJwtSecret } from "../config/auth.js";

/**
 * Emissão e validação dos access tokens (JWT).
 * O algoritmo é fixado na verificação: um token com "alg: none" ou outro algoritmo é recusado.
 */

export function signAccessToken({ userId, sessionId, perfil, nome, usuario }) {
    return jwt.sign({ perfil, nome, usuario, sid: String(sessionId) }, getJwtSecret(), {
        algorithm: authConfig.jwtAlgorithm,
        expiresIn: authConfig.accessTtlSeconds,
        issuer: authConfig.jwtIssuer,
        subject: String(userId)
    });
}

/** Retorna o payload ou null (assinatura inválida, expirado, emissor errado...). */
export function verifyAccessToken(token) {
    if (typeof token !== "string" || !token) return null;
    try {
        return jwt.verify(token, getJwtSecret(), {
            algorithms: [authConfig.jwtAlgorithm],
            issuer: authConfig.jwtIssuer
        });
    } catch {
        return null;
    }
}
