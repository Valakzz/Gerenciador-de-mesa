// Uso: npm run db:seed  (aplica as migrations antes, se necessário)
import { readFile } from "node:fs/promises";
import { database } from "../src/config/database.js";
import { runMigrations } from "../src/db/migrate.js";

const seedPath = new URL("../database/seeds/exemplo.sql", import.meta.url);

try {
    await runMigrations(database, { log: (message) => console.log(message) });
    await database.query(await readFile(seedPath, "utf8"));
    console.log("Dados de exemplo carregados.");
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await database.end();
}
