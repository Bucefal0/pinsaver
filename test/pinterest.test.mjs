import assert from "node:assert/strict";
import test from "node:test";
import {
  extractCandidates,
  isPinterestMediaUrl,
  isPinterestUrl,
  toResult,
  verifyCandidates
} from "../lib/pinterest.mjs";

const PIN_URL = "https://www.pinterest.com/pin/123/";

function pageWith(pin, extraHtml = "") {
  const props = { initialReduxState: { pins: { 123: { id: "123", ...pin } } } };
  return `<html><head>${extraHtml}</head><body>
    <script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify(props)}</script>
    <style>.x{background:url(https://i.pinimg.com/originals/d5/3b/01/ui-asset.png)}</style>
    <img src="https://i.pinimg.com/474x/e9/f5/80/related-pin.jpg">
  </body></html>`;
}

function fakeFetch(files) {
  return async (url, init = {}) => {
    const file = files[url];
    const headers = new Headers();
    if (!file) return new Response(null, { status: 403 });
    headers.set("content-type", file.type);
    headers.set("content-length", String(file.bytes));
    return new Response(init.method === "HEAD" ? null : "x", { status: 200, headers });
  };
}

test("validates Pinterest page and media hosts", () => {
  assert.equal(isPinterestUrl("https://es.pinterest.com/pin/123"), true);
  assert.equal(isPinterestUrl("https://www.pinterest.com.mx/pin/123/sent/"), true);
  assert.equal(isPinterestUrl("https://www.pinterest.es/pin/123"), true);
  assert.equal(isPinterestUrl("https://www.pinterest.co.uk/pin/123"), true);
  assert.equal(isPinterestUrl("https://pin.it/example"), true);
  assert.equal(isPinterestUrl("https://pinterest.com.evil.test/pin/123"), false);
  assert.equal(isPinterestUrl("https://pinterest.com.mx.evil.com/pin/123"), false);
  assert.equal(isPinterestUrl("https://evilpinterest.com/pin/123"), false);
  assert.equal(isPinterestMediaUrl("https://i.pinimg.com/736x/a/b.jpg"), true);
  assert.equal(isPinterestMediaUrl("https://example.com/a.jpg"), false);
});

test("uses only the pin's own images, ignoring related pins and site assets", () => {
  const html = pageWith({
    title: "Idea",
    images: {
      "60x60": { url: "https://i.pinimg.com/60x60/aa/bb/pin.jpg", width: 60, height: 60 },
      "236x": { url: "https://i.pinimg.com/236x/aa/bb/pin.jpg", width: 236, height: 177 },
      "736x": { url: "https://i.pinimg.com/736x/aa/bb/pin.jpg", width: 736, height: 550 },
      orig: { url: "https://i.pinimg.com/originals/aa/bb/pin.png", width: 1200, height: 900 }
    }
  });
  const result = extractCandidates(html, PIN_URL);

  assert.deepEqual(result.media.map((item) => item.url), [
    "https://i.pinimg.com/originals/aa/bb/pin.png",
    "https://i.pinimg.com/736x/aa/bb/pin.jpg",
    "https://i.pinimg.com/236x/aa/bb/pin.jpg"
  ]);
  assert.equal(result.title, "Idea");
});

test("lists video qualities, deriving MP4 from HLS and using a cover as poster", () => {
  const html = pageWith({
    images: { "736x": { url: "https://i.pinimg.com/736x/aa/bb/cover.jpg", width: 736, height: 1308 } },
    videos: {
      video_list: {
        V_720P: { url: "https://v1.pinimg.com/videos/mc/720p/aa/bb/clip.mp4", width: 720, height: 1280 },
        V_480P: { url: "https://v1.pinimg.com/videos/mc/expmp4/aa/bb/clip_480w.mp4", width: 480, height: 854 },
        V_HLSV3: { url: "https://v1.pinimg.com/videos/mc/hls/aa/bb/clip.m3u8" }
      }
    }
  });
  const result = extractCandidates(html, PIN_URL);

  assert.equal(result.media.every((item) => item.type === "video"), true);
  assert.equal(result.media[0].height, 1280);
  assert.equal(result.poster, "https://i.pinimg.com/736x/aa/bb/cover.jpg");
  assert.equal(
    new Set(result.media.map((item) => item.url)).size,
    result.media.length
  );
});

test("falls back to meta tags and drops originals Pinterest rejects (403)", async () => {
  const html = `<meta property="og:title" content="Sin JSON">
    <meta property="og:url" content="https://www.pinterest.com/pin/123/">
    <meta property="og:image" content="https://i.pinimg.com/736x/aa/bb/cc/pin.jpg">`;
  const extracted = extractCandidates(html, PIN_URL);
  const verified = await verifyCandidates(extracted.media, fakeFetch({
    "https://i.pinimg.com/originals/aa/bb/cc/pin.png": { type: "image/png", bytes: 900_000 },
    "https://i.pinimg.com/736x/aa/bb/cc/pin.jpg": { type: "image/jpeg", bytes: 120_000 },
    "https://i.pinimg.com/474x/aa/bb/cc/pin.jpg": { type: "image/jpeg", bytes: 60_000 }
  }));
  const result = toResult(extracted, verified);

  assert.deepEqual(result.media.map((item) => item.url), [
    "https://i.pinimg.com/originals/aa/bb/cc/pin.png",
    "https://i.pinimg.com/736x/aa/bb/cc/pin.jpg",
    "https://i.pinimg.com/474x/aa/bb/cc/pin.jpg"
  ]);
  assert.equal(result.media[0].label, "Original");
  assert.equal(result.media[0].size, "879 KB");
});

test("removes variants that are the same file as another option", async () => {
  const html = pageWith({
    images: {
      "736x": { url: "https://i.pinimg.com/736x/aa/bb/pin.jpg", width: 736, height: 550 },
      orig: { url: "https://i.pinimg.com/originals/aa/bb/pin.jpg", width: 736, height: 550 }
    }
  });
  const extracted = extractCandidates(html, PIN_URL);
  const verified = await verifyCandidates(extracted.media, fakeFetch({
    "https://i.pinimg.com/originals/aa/bb/pin.jpg": { type: "image/jpeg", bytes: 57_460 },
    "https://i.pinimg.com/736x/aa/bb/pin.jpg": { type: "image/jpeg", bytes: 57_460 }
  }));

  assert.equal(verified.length, 1);
  assert.equal(verified[0].original, true);
});

test("ignores generic login-wall metadata that does not belong to a pin", () => {
  const html = `<meta property="og:title" content="Cheat sheets | Sinif">
    <meta property="og:url" content="https://www.pinterest.com/">
    <meta property="og:image" content="https://i.pinimg.com/originals/d5/3b/01/ui-asset.png">`;
  const result = extractCandidates(html, PIN_URL);

  assert.equal(result.media.length, 0);
  assert.equal(result.title, "Contenido de Pinterest");
});

test("rejects pages without downloadable Pinterest media", () => {
  const result = extractCandidates("<html><head><title>Empty</title></head></html>", PIN_URL);
  assert.equal(result.media.length, 0);
});
