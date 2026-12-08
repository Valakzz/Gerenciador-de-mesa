import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);

// Parâmetros do scrypt (recomendação OWASP: N=2^17 é o ideal, 2^15 é o mínimo aceitável
// para um servidor modesto). Ficam gravados junto do hash, então podem subir no futuro
// sem invalidar as senhas antigas: needsRehash() avisa quando regravar.
const PARAMS = Object.freeze({ N: 2 ** 15, r: 8, p: 1 });
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

function derive(password, salt, { N, r, p }) {
    // O scrypt usa ~128*N*r bytes de memória; o limite padrão do Node (32 MiB) é justo demais.
    return scryptAsync(password.normalize("NFKC"), salt, KEY_LENGTH, { N, r, p, maxmem: 256 * N * r });
}

/** Gera o hash no formato `scrypt$N$r$p$sal$hash` (sal e hash em base64url). */
export async function hashPassword(password) {
    const salt = randomBytes(SALT_LENGTH);
    const key = await derive(password, salt, PARAMS);
    return ["scrypt", PARAMS.N, PARAMS.r, PARAMS.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

function parse(stored) {
    const [algorithm, N, r, p, salt, key] = String(stored || "").split("$");
    if (algorithm !== "scrypt" || !salt || !key) return null;
    const params = { N: Number(N), r: Number(r), p: Number(p) };
    if (!Object.values(params).every((value) => Number.isSafeInteger(value) && value > 0)) return null;
    return { params, salt: Buffer.from(salt, "base64url"), key: Buffer.from(key, "base64url") };
}

/** Compara em tempo constante. Hash corrompido ou desconhecido simplesmente não confere. */
export async function verifyPassword(password, stored) {
    const parsed = parse(stored);
    if (!parsed || typeof password !== "string") return false;
    const candidate = await derive(password, parsed.salt, parsed.params);
    return candidate.length === parsed.key.length && timingSafeEqual(candidate, parsed.key);
}

export function needsRehash(stored) {
    const parsed = parse(stored);
    return !parsed || parsed.params.N < PARAMS.N || parsed.params.r !== PARAMS.r || parsed.params.p !== PARAMS.p;
}

/**
 * Hash de uma senha qualquer, calculado uma vez. Usado quando o usuário não existe,
 * para o login levar o mesmo tempo e não revelar quais usuários estão cadastrados.
 */
let dummyHash = null;
export async function getDummyHash() {
    dummyHash ||= await hashPassword(randomBytes(16).toString("hex"));
    return dummyHash;
}
