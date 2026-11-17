/**
 * Envolve um handler assíncrono: erros de negócio (HttpError) viram JSON com o
 * status correspondente; erros inesperados são registrados e respondidos com
 * uma mensagem genérica, sem expor detalhes internos.
 */
// Coluna ou tabela inexistente: quase sempre o banco não recebeu as migrations mais recentes.
const OUTDATED_SCHEMA_CODES = new Set(["42703", "42P01"]);
const OUTDATED_SCHEMA_MESSAGE = "O banco de dados está desatualizado. Peça ao administrador para executar \"npm run db:migrate\".";

export function handle(genericMessage, handler) {
    return async (request, response) => {
        try {
            await handler(request, response);
        } catch (error) {
            const status = Number.isInteger(error.status) ? error.status : 500;
            if (status >= 500) request.log?.error({ err: error }, genericMessage);
            if (!response.headersSent) {
                const message = status < 500 ? error.message
                    : OUTDATED_SCHEMA_CODES.has(error.code) ? OUTDATED_SCHEMA_MESSAGE : genericMessage;
                response.status(status).json({ error: message });
            }
        }
    };
}
