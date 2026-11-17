/** Erro de negócio com status HTTP; a mensagem é segura para exibir ao cliente. */
export class HttpError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.name = "HttpError";
        this.status = status;
    }
}

export function httpError(message, status = 400) {
    return new HttpError(message, status);
}
