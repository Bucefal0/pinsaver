import { mkdir, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { getMediaFromPin, isPinterestMediaUrl } from "../../lib/pinterest.mjs";

const pinUrl = process.env.PIN_URL;
const outputDirectory = join(process.cwd(), "downloads");

if (!pinUrl) {
  throw new Error("No se recibió el enlace de Pinterest.");
}

const result = await getMediaFromPin(pinUrl);
const selected = result.media[0];
const response = await fetch(selected.url, {
  headers: {
    "user-agent": "Mozilla/5.0 (compatible; PinSaver/1.0)",
    accept: "image/*,video/*,*/*;q=0.8",
    referer: "https://www.pinterest.com/"
  },
  signal: AbortSignal.timeout(60_000),
  redirect: "follow"
});

if (!response.ok || !response.body) {
  throw new Error(`No se pudo descargar el archivo (${response.status}).`);
}

if (!isPinterestMediaUrl(response.url)) {
  throw new Error("El archivo se redirigió fuera de Pinterest.");
}

const extension = extname(new URL(response.url).pathname) || (selected.type === "video" ? ".mp4" : ".jpg");
const baseName = result.title
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, "-")
  .replace(/^-+|-+$/g, "")
  .slice(0, 80) || "pinterest";
const fileName = `${baseName}${extension}`;
const content = Buffer.from(await response.arrayBuffer());

await mkdir(outputDirectory, { recursive: true });
await writeFile(join(outputDirectory, fileName), content);

console.log(`Título: ${result.title}`);
console.log(`Tipo: ${selected.type}`);
console.log(`Resolución: ${selected.label}`);
console.log(`Archivo: ${fileName}`);
