import { handle } from "../lib/http.js";
import { parsePositiveInteger } from "../lib/validators.js";
import * as usuarios from "../services/usuariosService.js";

export const listarUsuarios = handle("Não foi possível carregar os usuários", async (_request, response) => {
    response.json(await usuarios.listUsers());
});

export const criarUsuario = handle("Não foi possível cadastrar o usuário", async (request, response) => {
    response.status(201).json(await usuarios.createUser(request.body || {}));
});

export const atualizarUsuario = handle("Não foi possível atualizar o usuário", async (request, response) => {
    response.json(await usuarios.updateUser({
        id: parsePositiveInteger(request.params.id, "id"),
        actorId: request.auth.user.id,
        body: request.body
    }));
});

export const redefinirSenha = handle("Não foi possível redefinir a senha", async (request, response) => {
    await usuarios.resetPassword({
        id: parsePositiveInteger(request.params.id, "id"),
        senha: request.body?.senha
    });
    response.status(204).end();
});
