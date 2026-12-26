import assert from "node:assert/strict";
import test from "node:test";
import { extractMedia, isPinterestMediaUrl, isPinterestUrl } from "../lib/pinterest.mjs";

test("validates Pinterest page and media hosts", () => {
  assert.equal(isPinterestUrl("https://es.pinterest.com/pin/123"), true);
  assert.equal(isPinterestUrl("https://pin.it/example"), true);
  assert.equal(isPinterestUrl("https://pinterest.com.evil.test/pin/123"), false);
  assert.equal(isPinterestMediaUrl("https://i.pinimg.com/736x/a/b.jpg"), true);
  assert.equal(isPinterestMediaUrl("https://example.com/a.jpg"), false);
});

test("extracts metadata image and embedded video qualities", () => {
  const html = `
    <meta property="og:title" content="Idea increíble">
    <meta property="og:description" content="Una inspiración para guardar">
    <meta property="og:image" content="https://i.pinimg.com/originals/aa/bb/image.jpg">
    <meta property="og:video" content="https://v.pinimg.com/videos/mc/123_720p.mp4">
    <script>{"url":"https://v.pinimg.com/videos/mc/123_1080p.mp4","width":1920,"height":1080}</script>
  `;
  const result = extractMedia(html);

  assert.equal(result.title, "Idea increíble");
  assert.equal(result.type, "video");
  assert.equal(result.media.length, 3);
  assert.equal(result.media[0].width, 1920);
  assert.match(result.preview, /image\.jpg$/);
});

test("infers dimensions from Pinterest CDN paths", () => {
  const html = `
    <meta property="og:image" content="https://i.pinimg.com/originals/aa/bb/image.jpg">
    <script>
      "https://i.pinimg.com/236x/aa/bb/image.jpg"
      "https://i.pinimg.com/736x/aa/bb/image.jpg"
    </script>
  `;
  const result = extractMedia(html);

  assert.deepEqual(
    result.media.map((media) => media.label),
    ["Original", "736px de ancho", "236px de ancho"]
  );
});

test("rejects pages without downloadable Pinterest media", () => {
  assert.throws(
    () => extractMedia("<html><head><title>Empty</title></head></html>"),
    /No encontramos/
  );
});
