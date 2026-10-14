import express              from "express";
import cors                 from "cors";
import { fileURLToPath }    from "node:url";
import apiRoutes            from "./routes/apiRoutes.js";
import webRoutes            from "./routes/webRoutes.js";

const app = express();
const publicDirectory = fileURLToPath(new URL("../public/", import.meta.url));

app.use(cors({ origin: true }));
app.use(express.json({ limit: "64kb" }));
app.use((_, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
});
app.use(express.static(publicDirectory));
app.use(webRoutes);
app.use(apiRoutes);

export default app;
