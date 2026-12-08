import dotenv from "dotenv";

// Carrega o .env uma única vez, antes de qualquer configuração ler process.env.
// Nos testes as variáveis são definidas pela própria suíte.
if (process.env.NODE_ENV !== "test") dotenv.config({ quiet: true });
