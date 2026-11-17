import { EventEmitter } from "node:events";

/**
 * Barramento em memória que avisa as telas conectadas por Server-Sent Events
 * quando algo muda. O evento só diz *o que* mudou; cada tela busca os dados
 * pela API, que continua aplicando as permissões do perfil.
 */
export const changeBus = new EventEmitter();
changeBus.setMaxListeners(0);

export const CHANGE_SCOPES = Object.freeze(["mesas", "pedidos", "caixa", "estoque"]);

export function publishChange(scopes) {
    changeBus.emit("change", { escopos: scopes, em: new Date().toISOString() });
}
