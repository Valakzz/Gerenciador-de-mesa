// Cadastra um usuário pelo terminal. Use para criar o primeiro administrador:
//   npm run usuario:criar
// Também aceita argumentos (útil em scripts): --usuario ana --nome "Ana" --perfil garcom
// A senha é sempre pedida no terminal (sem eco), nunca por argumento: argumentos ficam
// gravados no histórico do shell.
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { database } from "../src/config/database.js";
import { runMigrations } from "../src/db/migrate.js";
import { createUser } from "../src/services/usuariosService.js";

const { values } = parseArgs({
    options: {
        usuario: { type: "string" },
        nome: { type: "string" },
        perfil: { type: "string" }
    }
});

function ask(question, { hidden = false } = {}) {
    return new Promise((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        if (hidden) {
            // A pergunta é escrita antes; depois disso nada do que for digitado aparece na tela.
            process.stdout.write(question);
            question = "";
            rl._writeToOutput = () => {};
        }
        rl.question(question, (answer) => {
            rl.close();
            if (hidden) process.stdout.write("\n");
            resolve(answer.trim());
        });
    });
}

try {
    await runMigrations(database, { log: (message) => console.log(message) });
    const usuario = values.usuario || await ask("Usuário (login): ");
    const nome = values.nome || await ask("Nome exibido: ");
    const perfil = values.perfil || await ask("Perfil (garcom, cozinha, admin) [admin]: ") || "admin";
    const senha = await ask("Senha (mín. 8 caracteres): ", { hidden: true });
    const confirmacao = await ask("Repita a senha: ", { hidden: true });
    if (senha !== confirmacao) throw new Error("As senhas não conferem.");
    const user = await createUser({ usuario, nome, perfil, senha });
    console.log(`\n✔ Usuário "${user.usuario}" (${user.perfil}) cadastrado. Já pode entrar em /login.`);
} catch (error) {
    console.error(`\n✖ ${error.message}`);
    process.exitCode = 1;
} finally {
    await database.end();
}
