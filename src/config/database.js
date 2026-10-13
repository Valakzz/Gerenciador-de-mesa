import { Pool } from "pg";
import dotenv from "dotenv";

if (process.env.NODE_ENV !== "test") dotenv.config();

const testDatabaseUrl = process.env.NODE_ENV === "test" ? process.env.TEST_DATABASE_URL : undefined;
const poolConfig = testDatabaseUrl
    ? { connectionString: testDatabaseUrl }
    : {
        host: process.env.DB_HOST || "localhost",
        port: Number(process.env.DB_PORT || 5432),
        user: process.env.DB_USER || "postgres",
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME || "restaurante"
    };

export const database = new Pool(poolConfig);

database.on("error", (error) => {
    console.error("Erro inesperado no pool PostgreSQL:", error.message);
});
