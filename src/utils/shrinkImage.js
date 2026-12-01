import { isLowMemoryDevice } from "./inAppBrowser";

/**
 * Photos are made small on the phone, as soon as they are picked.
 *
 * 12 Nov 2026: "Save equipment" failed with a network error on a phone — photos
 * are now read up front and shrunk.
 * 30 Nov 2026 (client, Samsung S23+ via WhatsApp): "insufficient memory" after
 * picking photos at sign-up. Android closed the page while the camera / gallery
 * was open. So:
 * - photos are shrunk right after picking (prepareImageFile / pickFiles), one at
 *   a time, and only the small copy is kept — no full-size originals in memory;
 * - decoding uses createImageBitmap with a resize, so a 50 MP photo is not
 *   expanded to 200 MB of pixels; canvas and bitmap are freed straight away;
 * - weak phones and in-app browsers (WhatsApp, Facebook…) get 1280 px photos.
 * The axios interceptor (prepareFormData) is a safety net for files that did
 * not go through a picker; files already prepared are sent as they are.
 * Files the browser can't draw (PDF, Word, iPhone HEIC on most browsers) are
 * sent as they are; the server still converts HEIC.
 */
const MAX_SIDE = 1600;
const LOW_MEMORY_MAX_SIDE = 1280;
const QUALITY = 0.82;
const SHRINK_OVER_BYTES = 900 * 1024;

const prepared = new WeakSet();

export class UnreadableFileError extends Error {
  constructor(name) {
    super(`"${name || "A file"}" can't be read any more. Please pick it again and save.`);
    this.code = "FILE_UNREADABLE";
  }
}

export const isDrawableImage = (file) => /^image\/(jpe?g|png|webp)$/i.test(file?.type || "");

export function maxPhotoSide() {
  return isLowMemoryDevice() ? LOW_MEMORY_MAX_SIDE : MAX_SIDE;
}

/** Marks a file as ready to send (shrunk / taken with the in-page camera). */
export function markPrepared(file) {
  if (file && typeof file === "object") prepared.add(file);
  return file;
}

export function isPrepared(file) {
  return Boolean(file && typeof file === "object" && prepared.has(file));
}

/** Width / height without drawing the pixels. */
function imageSize(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = "async";
    const done = (fn) => {
      URL.revokeObjectURL(url);
      img.onload = null;
      img.onerror = null;
      fn();
    };
    img.onload = () => done(() => resolve({ img, width: img.naturalWidth || 1, height: img.naturalHeight || 1 }));
    img.onerror = () => done(() => reject(new Error("decode failed")));
    img.src = url;
  });
}

function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("decode failed"));
    };
    img.src = url;
  });
}

function freeCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function canvasToJpeg(canvas) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(resolve, "image/jpeg", QUALITY);
    } catch {
      resolve(null);
    }
  });
}

function drawToCanvas(source, srcW, srcH, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(srcW || 1, srcH || 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(srcW * scale));
  canvas.height = Math.max(1, Math.round(srcH * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    freeCanvas(canvas);
    return null;
  }
  ctx.fillStyle = "#fff"; // PNG transparency → white, not black, in JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Bitmap already scaled down while decoding (no full-size pixels in memory). */
async function decodeScaledBitmap(file, maxSide) {
  if (typeof createImageBitmap !== "function") return null;
  let size = null;
  try {
    size = await imageSize(file);
  } catch {
    return null;
  }
  const scale = Math.min(1, maxSide / Math.max(size.width, size.height));
  size.img.src = "";
  const opts = { imageOrientation: "from-image", resizeQuality: "high" };
  if (scale < 1) opts.resizeWidth = Math.max(1, Math.round(size.width * scale));
  try {
    return await createImageBitmap(file, opts);
  } catch {
    try {
      // Older browsers reject the options — plain decode (still freed at once)
      return await createImageBitmap(file);
    } catch {
      return null;
    }
  }
}

async function shrink(file, maxSide) {
  let canvas = null;
  let bitmap = null;
  try {
    bitmap = await decodeScaledBitmap(file, maxSide);
    if (bitmap) {
      canvas = drawToCanvas(bitmap, bitmap.width, bitmap.height, maxSide);
      if (typeof bitmap.close === "function") bitmap.close();
      bitmap = null;
    } else {
      const { img, url } = await loadImage(file);
      try {
        canvas = drawToCanvas(img, img.naturalWidth, img.naturalHeight, maxSide);
      } finally {
        URL.revokeObjectURL(url);
        img.src = "";
      }
    }
    if (!canvas) return null;
    const blob = await canvasToJpeg(canvas);
    if (!blob || blob.size >= file.size) return null;
    const base = (file.name || "photo").replace(/\.[^.]+$/, "");
    return new File([blob], `${base}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } finally {
    if (bitmap && typeof bitmap.close === "function") bitmap.close();
    freeCanvas(canvas);
  }
}

/**
 * Small, ready-to-send copy of a picked photo (other files come back as they
 * are). Never throws: when the phone can't draw the photo the original is kept.
 */
export async function prepareImageFile(file, { maxSide = maxPhotoSide() } = {}) {
  if (!file || isPrepared(file)) return file;
  if (!isDrawableImage(file) || file.size <= SHRINK_OVER_BYTES) return file;
  try {
    const small = await shrink(file, maxSide);
    if (small) return markPrepared(small);
  } catch {
    /* keep the original */
  }
  return file;
}

/** Returns a ready-to-send copy of one file. Throws UnreadableFileError. */
export async function prepareUploadFile(file) {
  if (isPrepared(file)) return file;
  if (isDrawableImage(file) && file.size > SHRINK_OVER_BYTES) {
    const small = await prepareImageFile(file);
    if (small !== file) return small;
  }
  // Read it now: on Android a picked file can become unreadable before Save
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new UnreadableFileError(file?.name);
  }
  return new File([buffer], file.name, { type: file.type, lastModified: file.lastModified });
}

/** New FormData with every file prepared; other fields copied in order. */
export async function prepareFormData(fd) {
  if (typeof FormData === "undefined" || !(fd instanceof FormData)) return fd;
  const entries = [...fd.entries()];
  if (!entries.some(([, v]) => v instanceof File && !isPrepared(v))) return fd;
  const out = new FormData();
  for (const [key, value] of entries) {
    if (value instanceof File) {
      const ready = await prepareUploadFile(value);
      out.append(key, ready, ready.name);
    } else {
      out.append(key, value);
    }
  }
  return out;
}
