const PINTEREST_HOST_PATTERN =
  /^(?:[a-z0-9-]+\.)*pinterest\.(?:com|com\.[a-z]{2}|co\.[a-z]{2}|[a-z]{2})$/i;
const PINTEREST_MEDIA_SUFFIXES = [".pinterest.com", ".pinimg.com"];
const MAX_HTML_BYTES = 6_000_000;
const MIN_IMAGE_WIDTH = 200;
const FALLBACK_IMAGE_SIZES = ["736x", "564x", "474x", "236x"];
const ORIGINAL_EXTENSIONS = ["jpg", "png", "webp", "gif"];
const BROWSER_HEADERS = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  "accept-language": "es,en;q=0.8"
};

export const MEDIA_HEADERS = {
  ...BROWSER_HEADERS,
  accept: "image/*,video/*,*/*;q=0.8",
  referer: "https://www.pinterest.com/"
};

export function isPinterestUrl(input) {
  try {
    const url = new URL(input);
    return url.protocol === "https:" &&
      (url.hostname === "pin.it" || PINTEREST_HOST_PATTERN.test(url.hostname));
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

  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attributes = {};
    for (const attribute of match[0].matchAll(/([:\w-]+)\s*=\s*(["'])(.*?)\2/gi)) {
      attributes[attribute[1].toLowerCase()] = decodeHtml(attribute[3]);
    }

    const key = attributes.property?.toLowerCase() || attributes.name?.toLowerCase();
    if (key && attributes.content && !values.has(key)) values.set(key, attributes.content);
  }

  return values;
}

function parsePageData(html) {
  for (const id of ["__PWS_INITIAL_PROPS__", "__PWS_DATA__"]) {
    const match = html.match(new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`));
    if (!match) continue;
    try {
      return JSON.parse(match[1]);
    } catch {
      // Se intenta con la siguiente fuente de datos.
    }
  }
  return null;
}

function pinIdFromUrl(url) {
  return url.match(/\/pin\/(?:[^/]*--)?(\d+)/)?.[1] ?? null;
}

function hasMedia(object) {
  return Boolean(
    object?.images?.orig?.url ||
    object?.images?.["736x"]?.url ||
    object?.videos?.video_list ||
    object?.story_pin_data?.pages
  );
}

function findPin(data, pinId) {
  const pins = data?.initialReduxState?.pins;
  if (pins && typeof pins === "object") {
    if (pinId && hasMedia(pins[pinId])) return pins[pinId];
    if (!pinId) {
      const first = Object.values(pins).find(hasMedia);
      if (first) return first;
    }
  }

  let fallback = null;
  const stack = [data];
  let visited = 0;
  while (stack.length > 0 && visited < 200_000) {
    const current = stack.pop();
    visited += 1;
    if (!current || typeof current !== "object") continue;

    if (!Array.isArray(current) && hasMedia(current)) {
      if (pinId && String(current.id) === pinId) return current;
      fallback ??= current;
    }
    for (const value of Object.values(current)) {
      if (value && typeof value === "object") stack.push(value);
    }
  }
  return pinId ? null : fallback;
}

function storyBlocks(pin) {
  return (pin.story_pin_data?.pages ?? []).flatMap((page) => page.blocks ?? []);
}

function imageCandidates(images) {
  if (!images || typeof images !== "object") return [];

  return Object.entries(images)
    // 600x315 es un recorte para redes sociales, no la imagen completa.
    .filter(([key, image]) => image?.url && key !== "600x315")
    .map(([key, image]) => ({
      url: image.url,
      type: "image",
      width: Number(image.width) || null,
      height: Number(image.height) || null,
      original: key === "orig"
    }))
    .filter((image) => image.original || !image.width || image.width >= MIN_IMAGE_WIDTH);
}

function videoCandidates(videoList) {
  if (!videoList || typeof videoList !== "object") return [];

  const candidates = [];
  const seen = new Set();
  const add = (candidate) => {
    if (seen.has(candidate.url)) return;
    seen.add(candidate.url);
    candidates.push(candidate);
  };

  for (const video of Object.values(videoList)) {
    if (!video?.url) continue;
    const pathname = new URL(video.url, "https://v1.pinimg.com").pathname.toLowerCase();

    if (/\.(mp4|mov|webm)$/.test(pathname)) {
      add({
        url: video.url,
        type: "video",
        width: Number(video.width) || null,
        height: Number(video.height) || null
      });
    } else if (pathname.endsWith(".m3u8") && pathname.includes("/hls/")) {
      add({
        url: video.url.replace("/hls/", "/720p/").replace(/\.m3u8(\?.*)?$/, ".mp4"),
        type: "video",
        width: null,
        height: null
      });
    }
  }

  return candidates;
}

function candidatesFromPin(pin) {
  const blocks = storyBlocks(pin);
  const videoList = pin.videos?.video_list ??
    blocks.find((block) => block.video?.video_list)?.video.video_list;
  const images = pin.images ?? blocks.find((block) => block.image?.images)?.image.images;

  const videos = videoCandidates(videoList);
  const stills = imageCandidates(images);
  return {
    media: videos.length > 0 ? videos : stills,
    poster: stills.find((image) => !image.original)?.url ?? stills[0]?.url ?? null
  };
}

function candidatesFromMeta(meta) {
  const videos = ["og:video", "og:video:url", "twitter:player:stream"]
    .map((key) => meta.get(key))
    .filter((url) => url && /\.(mp4|mov|webm)(\?|$)/i.test(url) && isPinterestMediaUrl(url))
    .map((url) => ({ url, type: "video", width: null, height: null }));

  const imageUrl = ["og:image", "twitter:image:src", "twitter:image"]
    .map((key) => meta.get(key))
    .find((url) => url && isPinterestMediaUrl(url));

  const poster = imageUrl ?? null;
  if (videos.length > 0) return { media: videos, poster };
  if (!imageUrl) return { media: [], poster: null };

  const parsed = new URL(imageUrl);
  const match = parsed.pathname.match(/^\/(?:originals|\d+x(?:\d+)?(?:_[A-Z]+)?)\/(.+)\.([a-z0-9]+)$/i);
  if (!match) {
    return { media: [{ url: imageUrl, type: "image", width: null, height: null }], poster };
  }

  const [, hashPath, extension] = match;
  const originalExtensions = [extension.toLowerCase(), ...ORIGINAL_EXTENSIONS]
    .filter((value, index, all) => all.indexOf(value) === index);

  return {
    poster,
    media: [
      ...originalExtensions.map((ext) => ({
        url: `${parsed.origin}/originals/${hashPath}.${ext}`,
        type: "image",
        width: null,
        height: null,
        original: true
      })),
      ...FALLBACK_IMAGE_SIZES.map((size) => ({
        url: `${parsed.origin}/${size}/${hashPath}.${extension}`,
        type: "image",
        width: Number.parseInt(size, 10),
        height: null
      }))
    ]
  };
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

function describe(media) {
  const dimensions = media.width && media.height ? `${media.width} × ${media.height}` : null;

  if (media.type === "video") {
    if (media.height) return `${media.height}p${dimensions ? ` · ${dimensions}` : ""}`;
    return "Calidad estándar";
  }
  if (media.original) return dimensions ? `Original · ${dimensions}` : "Original";
  if (dimensions) return dimensions;
  return media.width ? `${media.width}px de ancho` : "Imagen";
}

function rank(media) {
  if (media.original) return Number.POSITIVE_INFINITY;
  return (media.height ?? media.width ?? 0) * (media.width ?? 1);
}

function dedupeByDimensions(media) {
  const seen = new Set();
  return media.filter((item) => {
    if (!item.width || !item.height) return true;
    const key = `${item.type}:${item.width}x${item.height}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function extractCandidates(html, pageUrl = "https://www.pinterest.com/", pinOverride = null) {
  const meta = parseMeta(html);
  const data = parsePageData(html);
  const pin = pinOverride ?? (data ? findPin(data, pinIdFromUrl(pageUrl)) : null);

  let found = pin ? candidatesFromPin(pin) : { media: [], poster: null };
  const fromPin = found.media.length > 0;
  let useMeta = false;
  // Los metadatos solo sirven si la página es de un pin; una pantalla genérica de
  // inicio de sesión trae imágenes y títulos que no pertenecen al contenido pedido.
  if (!fromPin && /\/pin\//.test(meta.get("og:url") ?? "")) {
    found = candidatesFromMeta(meta);
    useMeta = true;
  }

  const media = dedupeByDimensions(
    found.media
      .filter((item) => isPinterestMediaUrl(item.url))
      .sort((a, b) => rank(b) - rank(a))
  );

  const clean = (value, limit) =>
    (typeof value === "string" ? value : "").replace(/\s+/g, " ").trim().slice(0, limit);
  return {
    url: pageUrl,
    fromPin,
    source: fromPin ? (pinOverride ? "api" : "page") : useMeta ? "meta" : "none",
    title: clean(
      pin?.title || pin?.grid_title || (useMeta && (meta.get("og:title") || meta.get("twitter:title"))),
      180
    ) || "Contenido de Pinterest",
    description: clean(
      pin?.description || (useMeta && (meta.get("og:description") || meta.get("description"))),
      300
    ),
    poster: found.poster,
    media
  };
}

async function fetchPinFromApi(pinId) {
  const data = JSON.stringify({
    options: {
      id: pinId,
      field_set_key: "unauth_react_main_pin",
      add_connection_type: false,
      exclude_collection_pin: true,
      fetch_pin_join_by_default: true
    },
    context: {}
  });
  const query = new URLSearchParams({ source_url: `/pin/${pinId}/`, data });

  try {
    const response = await fetch(`https://www.pinterest.com/resource/PinResource/get/?${query}`, {
      headers: {
        ...BROWSER_HEADERS,
        accept: "application/json",
        "x-requested-with": "XMLHttpRequest",
        "x-pinterest-pws-handler": "www/pin/[id].js"
      },
      signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) return null;
    const pin = (await response.json())?.resource_response?.data;
    return hasMedia(pin) ? pin : null;
  } catch {
    return null;
  }
}

export async function probeMedia(url, fetchImpl = fetch) {
  const attempt = async (method, headers = {}) => {
    const response = await fetchImpl(url, {
      method,
      headers: { ...MEDIA_HEADERS, ...headers },
      redirect: "follow",
      signal: AbortSignal.timeout(10_000)
    });
    if (response.body) await response.body.cancel().catch(() => {});
    return response;
  };

  try {
    let response = await attempt("HEAD");
    if (!response.ok) response = await attempt("GET", { range: "bytes=0-0" });
    if (!response.ok) return null;
    if (response.url && !isPinterestMediaUrl(response.url)) return null;

    const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!/^(image|video)\//.test(contentType)) return null;

    const total = response.headers.get("content-range")?.match(/\/(\d+)$/)?.[1];
    const bytes = Number(total ?? response.headers.get("content-length")) || null;
    return { bytes, contentType };
  } catch {
    return null;
  }
}

export async function verifyCandidates(candidates, fetchImpl = fetch) {
  const probes = await Promise.all(candidates.map((item) => probeMedia(item.url, fetchImpl)));
  const verified = [];
  const seen = new Set();
  let originalAccepted = false;

  candidates.forEach((item, index) => {
    const probe = probes[index];
    if (!probe) return;
    // Solo se conserva la extensión del original que Pinterest realmente acepta.
    if (item.original) {
      if (originalAccepted) return;
      originalAccepted = true;
    }

    const fingerprint = `${item.type}:${probe.bytes ?? item.url}:${probe.contentType}`;
    if (seen.has(fingerprint)) return;
    seen.add(fingerprint);
    verified.push({ ...item, bytes: probe.bytes, contentType: probe.contentType });
  });

  return verified;
}

export function toResult(extracted, verified) {
  const media = verified.map((item) => ({
    url: item.url,
    type: item.type,
    width: item.width,
    height: item.height,
    label: describe(item),
    size: formatBytes(item.bytes)
  }));

  return {
    url: extracted.url,
    title: extracted.title,
    description: extracted.description,
    type: media[0]?.type ?? "image",
    preview: extracted.poster,
    media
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
      headers: { ...BROWSER_HEADERS, accept: "text/html,application/xhtml+xml" },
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
    const pinId = pinIdFromUrl(page.url);

    // Los datos del pin por su ID son más fiables que el HTML, que cambia según el servidor.
    const apiPin = pinId ? await fetchPinFromApi(pinId) : null;
    const extracted = extractCandidates(page.html, page.url, apiPin);
    console.log(`[resolve] pin=${pinId ?? "?"} fuente=${extracted.source} opciones=${extracted.media.length}`);
    const verified = await verifyCandidates(extracted.media);

    if (verified.length === 0) {
      const error = new Error(
        extracted.media.length === 0
          ? "No encontramos una imagen o video descargable en este pin."
          : "Encontramos el pin, pero Pinterest no permite descargar su archivo en este momento."
      );
      error.status = 422;
      throw error;
    }

    return toResult(extracted, verified);
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      error.message = "Pinterest tardó demasiado en responder. Inténtalo de nuevo.";
      error.status = 504;
    }
    throw error;
  }
}
