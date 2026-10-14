import path                 from "node:path";
import { pathToFileURL }    from "node:url";
import app                  from "./src/app.js";
import os                   from 'node:os'

const PORT = process.env.PORT || 8080;
const HOST = process.env.HOST || "0.0.0.0";

// Função para descobrir o IP da máquina
function descobrirIP() {
  const interfaces = os.networkInterfaces()

  for (const nome in interfaces) {
    for (const interfaceInfo of interfaces[nome]) {
      if (interfaceInfo.family === 'IPv4' && !interfaceInfo.internal) {
        return interfaceInfo.address
      }
    }
  }

  return 'localhost'
}

const ip = descobrirIP()

export const server = app;

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    app.listen(PORT, HOST, () => {
        console.log(`Servidor disponível em http://localhost:${PORT}`);
        // Para um futuro cardapio 'console.log(`Acesso na rede local: http://${ip}:${PORT}/cardapio`);';
        console.log(`Acesso para o garcom: http://${ip}:${PORT}/garcom`);
        console.log(`Acesso para a cozinha: http://${ip}:${PORT}/cozinha`);
        console.log(`Acesso para o gerenciador: http://${ip}:${PORT}/gerenciador`);
        console.log(`Acesso para o caixa: http://${ip}:${PORT}/caixa`);
    });
}
