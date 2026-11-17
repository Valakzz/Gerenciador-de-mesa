import { changeBus } from "../lib/events.js";

const HEARTBEAT_MS = 25000;

/**
 * Server-Sent Events: mantém a conexão aberta e avisa quando mesas, pedidos,
 * caixa ou estoque mudam. O navegador então busca os dados pela API normal.
 */
export function streamEventos(request, response) {
    response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no"
    });
    response.write("retry: 3000\n");
    response.write(`event: ready\ndata: ${JSON.stringify({ perfil: request.auth.role })}\n\n`);

    const onChange = (change) => {
        response.write(`event: change\ndata: ${JSON.stringify(change)}\n\n`);
    };
    const heartbeat = setInterval(() => response.write(": ping\n\n"), HEARTBEAT_MS);
    heartbeat.unref();
    changeBus.on("change", onChange);

    const cleanup = () => {
        clearInterval(heartbeat);
        changeBus.off("change", onChange);
    };
    request.on("close", cleanup);
    response.on("error", cleanup);
}
