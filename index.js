import path                 from "node:path";
import { pathToFileURL }    from "node:url";
import app                  from "./src/app.js";

const PORT = process.env.PORT || 8080;
const HOST = process.env.HOST || "0.0.0.0";

export const server = app;

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    app.listen(PORT, HOST, () => {
        console.log(`Servidor disponível em http://localhost:${PORT}`);
        console.log(`Acesso na rede local: http://<IP_DA_MAQUINA>:${PORT}`);
    });
}
