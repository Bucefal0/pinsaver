const form = document.querySelector("#pin-form");
const urlInput = document.querySelector("#pin-url");
const analyzeButton = document.querySelector("#analyze-button");
const buttonText = analyzeButton.querySelector(".button-text");
const spinner = analyzeButton.querySelector(".spinner");
const errorMessage = document.querySelector("#form-error");
const result = document.querySelector("#result");
const resultTitle = document.querySelector("#result-title");
const resultDescription = document.querySelector("#result-description");
const imagePreview = document.querySelector("#image-preview");
const videoPreview = document.querySelector("#video-preview");
const mediaChip = document.querySelector("#media-chip");
const mediaOptions = document.querySelector("#media-options");
const optionsCount = document.querySelector("#options-count");
const downloadButton = document.querySelector("#download-button");
const resetButton = document.querySelector("#reset-button");
const previewError = document.querySelector("#preview-error");
const downloadStatus = document.querySelector("#download-status");

let resolvedMedia = null;

function setLoading(loading) {
  analyzeButton.disabled = loading;
  buttonText.textContent = loading ? "Analizando enlace" : "Buscar contenido";
  spinner.hidden = !loading;
}

function extensionFromUrl(url) {
  try {
    const extension = new URL(url).pathname.match(/\.[a-z0-9]+$/i)?.[0];
    return extension?.slice(1).toUpperCase() || "ARCHIVO";
  } catch {
    return "ARCHIVO";
  }
}

function downloadUrlFor(media, inline = false) {
  const title = resolvedMedia.title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "pinterest";
  const params = new URLSearchParams({
    url: media.url,
    name: `${title}-${media.label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}`
  });
  if (inline) params.set("inline", "1");
  return `/api/download?${params}`;
}

function showPreviewError(show) {
  previewError.hidden = !show;
}

function attachPreview(element, media) {
  let triedProxy = false;
  showPreviewError(false);
  element.onerror = () => {
    if (!triedProxy) {
      triedProxy = true;
      element.src = downloadUrlFor(media, true);
    } else {
      showPreviewError(true);
    }
  };
  element.referrerPolicy = "no-referrer";
  element.src = media.url;
}

function selectMedia(index) {
  const media = resolvedMedia.media[index];
  downloadButton.href = downloadUrlFor(media);
  downloadStatus.textContent = "";
  mediaChip.textContent = media.type === "video" ? "Video" : "Imagen";
  if (media.type === "video") {
    imagePreview.hidden = true;
    videoPreview.hidden = false;
    attachPreview(videoPreview, media);
  } else {
    videoPreview.pause();
    videoPreview.hidden = true;
    imagePreview.hidden = false;
    attachPreview(imagePreview, media);
  }
}

function renderResult(data) {
  resolvedMedia = data;
  resultTitle.textContent = data.title;
  resultDescription.textContent = data.description;
  optionsCount.textContent = `${data.media.length} ${data.media.length === 1 ? "opción" : "opciones"}`;
  mediaOptions.replaceChildren();

  data.media.forEach((media, index) => {
    const label = document.createElement("label");
    label.className = "media-option";

    const input = document.createElement("input");
    input.type = "radio";
    input.name = "resolution";
    input.value = String(index);
    input.checked = index === 0;
    input.addEventListener("change", () => selectMedia(index));

    const main = document.createElement("span");
    main.className = "option-main";
    main.innerHTML = `
      <span class="radio-dot" aria-hidden="true"></span>
      <span>
        <span class="option-title"></span>
        <span class="option-format"></span>
      </span>
    `;
    main.querySelector(".option-title").textContent = media.label;
    main.querySelector(".option-format").textContent =
      `${media.type === "video" ? "Video" : "Imagen"} · ${extensionFromUrl(media.url)}${media.size ? ` · ${media.size}` : ""}`;

    const badge = document.createElement("span");
    badge.className = "recommended";
    badge.textContent = index === 0 ? "Mejor" : "";

    label.append(input, main, badge);
    mediaOptions.append(label);
  });

  selectMedia(0);
  result.hidden = false;
  result.scrollIntoView({ behavior: "smooth", block: "start" });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorMessage.textContent = "";
  const url = urlInput.value.trim();

  if (!url) {
    errorMessage.textContent = "Pega primero un enlace de Pinterest.";
    urlInput.focus();
    return;
  }

  setLoading(true);
  result.hidden = true;
  try {
    const response = await fetch("/api/resolve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "No se pudo analizar el enlace.");
    renderResult(payload);
  } catch (error) {
    errorMessage.textContent = error.message || "Ocurrió un error inesperado.";
  } finally {
    setLoading(false);
  }
});

downloadButton.addEventListener("click", async (event) => {
  event.preventDefault();
  if (downloadButton.getAttribute("aria-busy") === "true") return;

  downloadButton.setAttribute("aria-busy", "true");
  downloadStatus.className = "download-status";
  downloadStatus.textContent = "Preparando descarga…";

  try {
    const response = await fetch(downloadButton.href);
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "No se pudo descargar el archivo.");
    }

    const filename = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "pinterest";
    const blobUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
    downloadStatus.textContent = "¡Descarga lista!";
  } catch (error) {
    downloadStatus.className = "download-status error";
    downloadStatus.textContent = error.message;
  } finally {
    downloadButton.removeAttribute("aria-busy");
  }
});

resetButton.addEventListener("click", () => {
  result.hidden = true;
  resolvedMedia = null;
  videoPreview.removeAttribute("src");
  imagePreview.removeAttribute("src");
  urlInput.value = "";
  urlInput.focus();
  window.scrollTo({ top: 0, behavior: "smooth" });
});
