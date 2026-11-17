// Uso: npm run db:migrate
import { database } from "../src/config/database.js";
import { runMigrations } from "../src/db/migrate.js";

try {
    await runMigrations(database, { log: (message) => console.log(message) });
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await database.end();
}
