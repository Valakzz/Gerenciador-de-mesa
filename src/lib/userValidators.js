import { authConfig, ROLES } from "../config/auth.js";
import { httpError } from "./errors.js";

// "Administração" é o responsável gravado nos pedidos lançados pelo admin.
const RESERVED_NAMES = new Set(["administração", "administracao", "não informado", "nao informado"]);

/** Login: minúsculo, 3 a 40 caracteres, só letras, números, ponto, hífen e sublinhado. */
export function normalizeUsuario(value) {
    if (typeof value !== "string") throw httpError("Informe o usuário", 400);
    const usuario = value.trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) {
        throw httpError("O usuário deve ter de 3 a 40 caracteres: letras sem acento, números, ponto, hífen ou sublinhado", 400);
    }
    return usuario;
}

export function normalizeNome(value) {
    if (typeof value !== "string" || !value.trim()) throw httpError("Informe o nome", 400);
    const nome = value.trim().replace(/\s+/g, " ");
    if (nome.length > 80) throw httpError("O nome não pode exceder 80 caracteres", 400);
    if (RESERVED_NAMES.has(nome.toLowerCase())) throw httpError("Este nome é reservado pelo sistema", 400);
    return nome;
}

export function normalizePerfil(value) {
    if (!ROLES.includes(value)) throw httpError(`Perfil inválido. Use: ${ROLES.join(", ")}`, 400);
    return value;
}

export function validateNewPassword(value) {
    if (typeof value !== "string") throw httpError("Informe a senha", 400);
    if (value.length < authConfig.minPasswordLength) {
        throw httpError(`A senha deve ter pelo menos ${authConfig.minPasswordLength} caracteres`, 400);
    }
    // O scrypt aceita qualquer tamanho, mas senhas gigantes só servem para gastar CPU do servidor.
    if (value.length > 200) throw httpError("A senha não pode exceder 200 caracteres", 400);
    return value;
}
