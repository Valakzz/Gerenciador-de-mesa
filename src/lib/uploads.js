import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

/** Pasta dos arquivos enviados (fotos dos produtos). Fora do git; configurável por UPLOADS_DIR. */
export const UPLOADS_DIRECTORY = path.resolve(
    process.env.UPLOADS_DIR || fileURLToPath(new URL("../../uploads/", import.meta.url))
);
export const UPLOADS_URL_PREFIX = "/uploads/";
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Identifica a imagem pelo conteúdo (não pela extensão informada pelo navegador). */
export function detectImageType(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
    if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
    return null;
}

/** Grava a foto em uploads/produtos e devolve a URL pública. */
export async function saveProductPhoto(foodId, buffer, extension) {
    const directory = path.join(UPLOADS_DIRECTORY, "produtos");
    await mkdir(directory, { recursive: true });
    const fileName = `${Number(foodId)}-${randomUUID()}.${extension}`;
    await writeFile(path.join(directory, fileName), buffer, { flag: "wx" });
    return `${UPLOADS_URL_PREFIX}produtos/${fileName}`;
}

/** Apaga uma foto antiga (só arquivos dentro da pasta de uploads). Falhas são ignoradas. */
export async function removeUploadedFile(url) {
    if (typeof url !== "string" || !url.startsWith(`${UPLOADS_URL_PREFIX}produtos/`)) return;
    const target = path.resolve(UPLOADS_DIRECTORY, url.slice(UPLOADS_URL_PREFIX.length));
    if (!target.startsWith(path.join(UPLOADS_DIRECTORY, "produtos") + path.sep)) return;
    await unlink(target).catch(() => {});
}
