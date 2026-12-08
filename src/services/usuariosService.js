import { httpError } from "../lib/errors.js";
import { hashPassword } from "../lib/password.js";
import { withTransaction } from "../lib/transaction.js";
import { normalizeNome, normalizePerfil, normalizeUsuario, validateNewPassword } from "../lib/userValidators.js";
import * as sessoes from "../repositories/sessoesRepository.js";
import * as usuarios from "../repositories/usuariosRepository.js";

/** Cadastro de usuários (tela /usuarios, só admin, e o script `npm run usuario:criar`). */

const UNIQUE_VIOLATION = "23505";

function toDto(row) {
    return {
        id: Number(row.id),
        usuario: row.usuario,
        nome: row.nome,
        perfil: row.perfil,
        ativo: row.ativo,
        criado_em: row.criado_em,
        ultimo_login_em: row.ultimo_login_em
    };
}

function translateUniqueViolation(error) {
    if (error.code !== UNIQUE_VIOLATION) return error;
    return error.constraint === "usuarios_usuario_unico"
        ? httpError("Já existe um usuário com este login", 409)
        : httpError("Já existe um usuário com este nome", 409);
}

export async function listUsers() {
    return (await usuarios.list()).map(toDto);
}

export async function createUser({ usuario, nome, perfil, senha }) {
    const data = {
        usuario: normalizeUsuario(usuario),
        nome: normalizeNome(nome),
        perfil: normalizePerfil(perfil),
        senhaHash: await hashPassword(validateNewPassword(senha))
    };
    try {
        return toDto(await usuarios.insert(data));
    } catch (error) {
        throw translateUniqueViolation(error);
    }
}

/** Altera nome, perfil e/ou ativo. O admin não pode se rebaixar nem se desativar. */
export async function updateUser({ id, actorId, body }) {
    const fields = {};
    if (body?.nome !== undefined) fields.nome = normalizeNome(body.nome);
    if (body?.perfil !== undefined) fields.perfil = normalizePerfil(body.perfil);
    if (body?.ativo !== undefined) {
        if (typeof body.ativo !== "boolean") throw httpError("ativo deve ser verdadeiro ou falso", 400);
        fields.ativo = body.ativo;
    }
    if (!Object.keys(fields).length) throw httpError("Nenhuma alteração informada", 400);

    const isSelf = Number(id) === Number(actorId);
    if (isSelf && (fields.ativo === false || (fields.perfil && fields.perfil !== "admin"))) {
        throw httpError("Você não pode desativar nem trocar o perfil do seu próprio usuário", 409);
    }

    try {
        return await withTransaction("atualização de usuário", async (client) => {
            const current = await usuarios.lockById(client, id);
            if (!current) throw httpError("Usuário não encontrado", 404);
            const losesAdmin = current.perfil === "admin" && current.ativo
                && (fields.ativo === false || (fields.perfil && fields.perfil !== "admin"));
            if (losesAdmin && await usuarios.countActiveAdmins(client) <= 1) {
                throw httpError("É preciso manter pelo menos um administrador ativo", 409);
            }
            const updated = await usuarios.update(id, fields, client);
            // Sem acesso ou com outro perfil: as sessões abertas precisam entrar de novo.
            if (fields.ativo === false || (fields.perfil && fields.perfil !== current.perfil)) {
                await sessoes.deleteByUsuario(id, {}, client);
            }
            return toDto(updated);
        });
    } catch (error) {
        throw translateUniqueViolation(error);
    }
}

/** Define uma nova senha (o admin resetando a de alguém) e derruba as sessões daquele usuário. */
export async function resetPassword({ id, senha }) {
    const senhaHash = await hashPassword(validateNewPassword(senha));
    await withTransaction("redefinição de senha", async (client) => {
        const current = await usuarios.lockById(client, id);
        if (!current) throw httpError("Usuário não encontrado", 404);
        await usuarios.updatePasswordHash(id, senhaHash, client);
        await sessoes.deleteByUsuario(id, {}, client);
    });
}

export async function hasAnyUser() {
    return (await usuarios.count()) > 0;
}
