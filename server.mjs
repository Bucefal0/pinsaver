import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import {
  MEDIA_HEADERS,
  getMediaFromPin,
  isPinterestMediaUrl,
  isPinterestUrl
} from "./lib/pinterest.mjs";

const publicDirectory = fileURLToPath(new URL("./public/", import.meta.url));
const port = Number.parseInt(process.env.PORT ?? "3000", 10);

function sendJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) throw new Error("La solicitud es demasiado grande.");
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("La solicitud no contiene JSON válido.");
  }
}

async function handleResolve(request, response) {
  const { url } = await readJson(request);
  if (typeof url !== "string" || !isPinterestUrl(url)) {
    return sendJson(response, 400, {
      error: "Introduce un enlace válido de pinterest.com o pin.it."
    });
  }

  try {
    const result = await getMediaFromPin(url);
    return sendJson(response, 200, result);
  } catch (error) {
    const status = error.status ?? 422;
    return sendJson(response, status, {
      error: error.message || "No se pudo analizar este enlace."
    });
  }
}

async function handleDownload(request, requestUrl, response) {
  const mediaUrl = requestUrl.searchParams.get("url");
  const suggestedName = requestUrl.searchParams.get("name") ?? "pinterest-media";
  const inline = requestUrl.searchParams.get("inline") === "1";

  if (!mediaUrl || !isPinterestMediaUrl(mediaUrl)) {
    return sendJson(response, 400, { error: "El archivo solicitado no es válido." });
  }

  const abort = new AbortController();
  response.on("close", () => abort.abort());

  try {
    const headers = { ...MEDIA_HEADERS };
    if (request.headers.range) headers.range = request.headers.range;

    const upstream = await fetch(mediaUrl, {
      headers,
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(120_000)]),
      redirect: "follow"
    });

    if (!upstream.ok || !upstream.body) {
      return sendJson(response, 502, {
        error: `Pinterest rechazó la descarga (código ${upstream.status}). Vuelve a analizar el enlace e inténtalo de nuevo.`
      });
    }

    const finalUrl = new URL(upstream.url);
    if (!isPinterestMediaUrl(finalUrl.href)) {
      return sendJson(response, 422, {
        error: "El archivo se redirigió fuera de Pinterest."
      });
    }

    const extension = extname(finalUrl.pathname) || ".bin";
    const safeName = suggestedName
      .replace(/[^\p{L}\p{N}._-]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "pinterest-media";

    const responseHeaders = {
      "content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${safeName}${safeName.endsWith(extension) ? "" : extension}"`,
      "cache-control": "private, max-age=3600",
      "accept-ranges": "bytes"
    };
    for (const name of ["content-length", "content-range"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders[name] = value;
    }

    response.writeHead(upstream.status, responseHeaders);
    await pipeline(Readable.fromWeb(upstream.body), response);
  } catch (error) {
    if (response.headersSent) response.destroy();
    else sendJson(response, 502, { error: "No se pudo completar la descarga." });
  }
}

async function serveStatic(requestUrl, response) {
  const requestedPath = requestUrl.pathname === "/" ? "index.html" : requestUrl.pathname.slice(1);
  const normalizedPath = normalize(requestedPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = join(publicDirectory, normalizedPath);
  const relative = filePath.slice(publicDirectory.length);

  if (relative === "" || relative.startsWith("/..") || relative.includes("\0")) {
    response.writeHead(403);
    return response.end("Forbidden");
  }

  try {
    const file = await stat(filePath);
    if (!file.isFile()) throw new Error("Not a file");
  } catch {
    response.writeHead(404);
    return response.end("Not found");
  }

  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml"
  };
  response.writeHead(200, {
    "content-type": contentTypes[extname(filePath)] ?? "application/octet-stream",
    "x-content-type-options": "nosniff"
  });
  createReadStream(filePath).pipe(response);
}

const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

  if (request.method === "GET" && requestUrl.pathname === "/health") {
    return sendJson(response, 200, { status: "ok" });
  }

  if (request.method === "POST" && requestUrl.pathname === "/api/resolve") {
    try {
      return await handleResolve(request, response);
    } catch (error) {
      return sendJson(response, 400, { error: error.message });
    }
  }

  if (request.method === "GET" && requestUrl.pathname === "/api/download") {
    return handleDownload(request, requestUrl, response);
  }

  if (request.method === "GET") return serveStatic(requestUrl, response);

  response.writeHead(405, { allow: "GET, POST" });
  response.end();
});

server.listen(port, "0.0.0.0", () => {
  console.log(`PinSaver disponible en http://localhost:${port}`);
});
