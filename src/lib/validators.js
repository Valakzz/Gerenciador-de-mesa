import { httpError } from "./errors.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parsePositiveInteger(value, fieldName) {
    if (value === undefined || value === null || value === "") {
        throw httpError(`${fieldName} é obrigatório`, 400);
    }
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw httpError(`${fieldName} deve ser um inteiro positivo`, 400);
    }
    return parsed;
}

/** Converte um valor monetário (número ou texto com ponto) em centavos inteiros. */
export function parseCurrencyCents(value, fieldName, { allowZero = true } = {}) {
    const amount = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 ||
        Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001 ||
        (!allowZero && amount === 0)) {
        throw httpError(`${fieldName} deve ser um valor monetário válido com até duas casas decimais`, 400);
    }
    return Math.round(amount * 100);
}

/** Centavos -> texto decimal aceito pelo PostgreSQL em colunas NUMERIC(12, 2). */
export function formatMoney(cents) {
    return (cents / 100).toFixed(2);
}

/** Quantidade de estoque com até três casas decimais. */
export function parseStockQuantity(value, field, { allowZero = false } = {}) {
    const number = typeof value === "string" && value.trim() ? Number(value) : value;
    const decimalRepresentation = typeof number === "number" && Number.isFinite(number)
        ? number.toString().toLowerCase()
        : "";
    const [coefficient, exponentText = "0"] = decimalRepresentation.split("e");
    const decimalPlaces = (coefficient.split(".")[1]?.length || 0) - Number(exponentText);
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0
        || number >= 100000000000 || (!allowZero && number === 0) || decimalPlaces > 3) {
        throw httpError(`${field} deve ser uma quantidade válida com até três casas decimais`, 400);
    }
    return Math.round(number * 1000) / 1000;
}

export function normalizeText(value, field, { required = false, max = 120 } = {}) {
    if (value === undefined || value === null) {
        if (required) throw httpError(`${field} é obrigatório`, 400);
        return null;
    }
    if (typeof value !== "string") throw httpError(`${field} deve ser texto`, 400);
    const normalized = value.trim();
    if (required && !normalized) throw httpError(`${field} é obrigatório`, 400);
    if (normalized.length > max) throw httpError(`${field} não pode exceder ${max} caracteres`, 400);
    return normalized || null;
}

export function normalizeObservation(value) {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string") throw httpError("A observação deve ser texto", 400);
    const observation = value.trim();
    if (observation.length > 500) throw httpError("A observação não pode exceder 500 caracteres", 400);
    return observation;
}

export function normalizeWaiterNickname(value) {
    if (typeof value !== "string") throw httpError("Informe o apelido do garçom", 400);
    const nickname = value.trim();
    if (!nickname) throw httpError("Informe o apelido do garçom", 400);
    if (nickname.length > 80) throw httpError("O apelido do garçom não pode exceder 80 caracteres", 400);
    return nickname;
}

export function requireIdempotencyKey(value) {
    const key = String(value || "").trim();
    if (!UUID_PATTERN.test(key)) throw httpError("Idempotency-Key UUID é obrigatório", 400);
    return key;
}
