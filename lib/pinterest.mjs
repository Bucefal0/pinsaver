const PINTEREST_PAGE_HOSTS = new Set(["pinterest.com", "www.pinterest.com", "pin.it"]);
const PINTEREST_MEDIA_SUFFIXES = [".pinterest.com", ".pinimg.com"];
const MAX_HTML_BYTES = 4_000_000;

export function isPinterestUrl(input) {
  try {
    const url = new URL(input);
    return url.protocol === "https:" &&
      (url.hostname.endsWith(".pinterest.com") || PINTEREST_PAGE_HOSTS.has(url.hostname));
  } catch {
    return false;
  }
}

export function isPinterestMediaUrl(input) {
  try {
    const url = new URL(input);
    return url.protocol === "https:" &&
      PINTEREST_MEDIA_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix));
  } catch {
    return false;
  }
}

function decodeHtml(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\\u002F/g, "/")
    .replace(/\\\//g, "/");
}

function parseMeta(html) {
  const values = new Map();
  const tagPattern = /<meta\b[^>]*>/gi;

  for (const match of html.matchAll(tagPattern)) {
    const attributes = {};
    for (const attribute of match[0].matchAll(/([:\w-]+)\s*=\s*(["'])(.*?)\2/gi)) {
      attributes[attribute[1].toLowerCase()] = decodeHtml(attribute[3]);
    }

    const key = attributes.property?.toLowerCase() || attributes.name?.toLowerCase();
    if (key && attributes.content) values.set(key, attributes.content);
  }

  return values;
}

function readableType(url) {
  const pathname = new URL(url).pathname.toLowerCase();
  if (pathname.endsWith(".m3u8")) return "stream";
  if ([".mp4", ".mov", ".webm"].some((extension) => pathname.endsWith(extension))) return "video";
  return "image";
}

function formatBytes(bytes) {
  if (!bytes || !Number.isFinite(bytes)) return "";
  const units = ["B", "KB", "MB", "GB"];
  let amount = bytes;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  return `${amount >= 10 || index === 0 ? amount.toFixed(0) : amount.toFixed(1)} ${units[index]}`;
}

function qualityLabel(width, height, type, index) {
  if (width && height) return `${width} × ${height}`;
  if (width) return `${width}px de ancho`;
  if (type === "video") return index === 0 ? "Mejor calidad" : "Otra calidad";
  return "Original";
}

function dimensionsFromUrl(url) {
  const normalized = decodeHtml(url);
  const dimensionPath = normalized.match(/\/(\d{2,4})x(\d{2,4})?(?:\/|_)/i);
  if (dimensionPath) {
    return {
      width: Number(dimensionPath[1]),
      height: dimensionPath[2] ? Number(dimensionPath[2]) : null
    };
  }

  const videoQuality = normalized.match(/[_-](\d{3,4})p(?:[_\-.])/i);
  if (videoQuality) {
    const height = Number(videoQuality[1]);
    return { width: height * 16 / 9, height };
  }

  return { width: null, height: null };
}

function mediaArea(media) {
  if (new URL(media.url).pathname.includes("/originals/")) return Number.POSITIVE_INFINITY;
  return (media.width ?? 0) * (media.height ?? media.width ?? 1);
}

export function extractMedia(html, pageUrl = "https://www.pinterest.com/pin/example/") {
  const meta = parseMeta(html);
  const candidates = new Map();

  const addCandidate = (rawUrl, type, width, height, priority = 0) => {
    if (typeof rawUrl !== "string") return;
    const cleanUrl = decodeHtml(rawUrl).replace(/[<>"]/g, "");
    if (!isPinterestMediaUrl(cleanUrl)) return;
    const detectedType = type ?? readableType(cleanUrl);
    if (detectedType === "stream") return;
    const inferredDimensions = dimensionsFromUrl(cleanUrl);

    const current = candidates.get(cleanUrl);
    if (!current || priority > current.priority) {
      candidates.set(cleanUrl, {
        url: cleanUrl,
        type: detectedType,
        width: Number(width) || inferredDimensions.width,
        height: Number(height) || inferredDimensions.height,
        priority
      });
    }
  };

  const mediaTags = [
    ["og:video", "video"],
    ["og:video:url", "video"],
    ["twitter:player:stream", "video"],
    ["og:image", "image"],
    ["twitter:image", "image"],
    ["twitter:image:src", "image"]
  ];
  for (const [key, type] of mediaTags) {
    addCandidate(
      meta.get(key),
      type,
      meta.get(`${key}:width`),
      meta.get(`${key}:height`),
      100
    );
  }

  const jsonPatterns = [
    /https:(?:\\\/|\/){2}[^"'\\\s<]+?\.(?:mp4|mov|webm)(?:\?[^"'\\\s<]*)?/gi,
    /https:(?:\\\/|\/){2}[^"'\\\s<]+?\.(?:jpe?g|png|webp|gif)(?:\?[^"'\\\s<]*)?/gi
  ];
  for (const pattern of jsonPatterns) {
    for (const match of html.matchAll(pattern)) {
      addCandidate(match[0], readableType(match[0]), null, null, 20);
    }
  }

  const dimensionObjects = [
    /"url"\s*:\s*"([^"]+)"[^{}]{0,500}?"width"\s*:\s*(\d+)[^{}]{0,200}?"height"\s*:\s*(\d+)/g,
    /"width"\s*:\s*(\d+)[^{}]{0,200}?"height"\s*:\s*(\d+)[^{}]{0,500}?"url"\s*:\s*"([^"]+)"/g
  ];
  for (const match of html.matchAll(dimensionObjects[0])) {
    addCandidate(match[1], null, match[2], match[3], 50);
  }
  for (const match of html.matchAll(dimensionObjects[1])) {
    addCandidate(match[3], null, match[1], match[2], 50);
  }

  const ordered = [...candidates.values()]
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === "video" ? -1 : 1;
      return mediaArea(b) - mediaArea(a) || b.priority - a.priority;
    });

  if (ordered.length === 0) {
    const error = new Error("No encontramos una imagen o video descargable en este pin.");
    error.status = 422;
    throw error;
  }

  const title = (meta.get("og:title") || meta.get("twitter:title") || "Contenido de Pinterest")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  const description = (meta.get("og:description") || meta.get("description") || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);

  return {
    url: pageUrl,
    title,
    description,
    type: ordered[0].type,
    preview: ordered.find((item) => item.type === "image")?.url ??
      ordered.find((item) => item.type === "video")?.url,
    media: ordered.map(({ priority, ...item }, index) => ({
      ...item,
      label: qualityLabel(item.width, item.height, item.type, index),
      size: formatBytes(item.bytes)
    }))
  };
}

async function fetchPinterestPage(initialUrl) {
  let current = new URL(initialUrl);

  for (let redirect = 0; redirect < 5; redirect += 1) {
    if (!isPinterestUrl(current.href)) {
      const error = new Error("Pinterest redirigió el enlace a un sitio no permitido.");
      error.status = 422;
      throw error;
    }

    const response = await fetch(current, {
      headers: {
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126 Safari/537.36",
        accept: "text/html,application/xhtml+xml",
        "accept-language": "es,en;q=0.8"
      },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000)
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) break;
      current = new URL(location, current);
      continue;
    }

    if (!response.ok) {
      const error = new Error("Pinterest no permitió acceder al enlace o el pin no existe.");
      error.status = response.status === 404 ? 404 : 502;
      throw error;
    }

    const bytes = [];
    let total = 0;
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_HTML_BYTES) {
        await reader.cancel();
        throw new Error("La página del pin es demasiado grande para procesarla.");
      }
      bytes.push(Buffer.from(value));
    }

    return { html: Buffer.concat(bytes).toString("utf8"), url: current.href };
  }

  throw new Error("Pinterest generó demasiadas redirecciones.");
}

export async function getMediaFromPin(url) {
  try {
    const page = await fetchPinterestPage(url);
    return extractMedia(page.html, page.url);
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      error.message = "Pinterest tardó demasiado en responder. Inténtalo de nuevo.";
      error.status = 504;
    }
    throw error;
  }
}
