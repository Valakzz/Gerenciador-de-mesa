import { createHash, timingSafeEqual } from "crypto";

const ROLE_ENV = [
    ["garcom", "GARCOM_TOKEN"],
    ["cozinha", "COZINHA_TOKEN"],
    ["caixa", "CAIXA_TOKEN"],
    ["admin", "ADMIN_TOKEN"],
    ["gerencia", "GERENCIA_TOKEN"]
];

function tokenDigest(value) {
    return createHash("sha256").update(value).digest();
}

export function authenticate(request, response, next) {
    const authorization = request.get("Authorization") || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) {
        return response.status(401).json({ error: "Autenticação necessária" });
    }

    const presentedDigest = tokenDigest(match[1]);
    const matchedRoles = ROLE_ENV.filter(([, envName]) => {
        const configuredToken = process.env[envName];
        if (!configuredToken) return false;
        return timingSafeEqual(presentedDigest, tokenDigest(configuredToken));
    }).map(([role]) => role);

    if (matchedRoles.length !== 1) {
        return response.status(401).json({ error: "Credencial inválida ou configuração ambígua" });
    }

    request.auth = { role: matchedRoles[0] };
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
