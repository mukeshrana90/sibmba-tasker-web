import { toast } from "react-toastify";
import { isDrawableImage, prepareImageFile } from "./shrinkImage";

// Same rules as the backend (middleware/logisticsUpload.js): only images
// (incl. iPhone HEIC/HEIF), PDF and Word files, each up to the server limit —
// backend .env LOGISTICS_UPLOAD_MAX_MB, sent in GET /logistics/session
// config.upload.max_file_mb (useLogisticsConfig calls setUploadLimitMb).
export const MAX_UPLOAD_MB = 10; // default until the session config loads
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

let limitMb = MAX_UPLOAD_MB;

export function setUploadLimitMb(mb) {
  const n = Number(mb);
  if (Number.isFinite(n) && n > 0) limitMb = n;
}

export function getUploadLimitMb() {
  return limitMb;
}

export const PHOTO_ACCEPT = "image/*,.heic,.heif";
export const DOC_ACCEPT = ".pdf,image/*,.heic,.heif";

const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif", "heic", "heif"]);
const DOCUMENT_EXTS = new Set(["pdf", "doc", "docx"]);

function fileExt(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
}

/**
 * Error message for one file, or null when it may be uploaded.
 * imagesOnly: photo pickers (no PDF / Word).
 */
export function uploadFileError(file, { imagesOnly = false, ignoreSize = false } = {}) {
  if (!file) return null;
  const ext = fileExt(file.name);
  const isImage = ext ? IMAGE_EXTS.has(ext) : String(file.type || "").startsWith("image/");
  if (imagesOnly && !isImage) {
    return `${file.name}: photos must be images (JPG, PNG or iPhone HEIC)`;
  }
  if (!isImage && !DOCUMENT_EXTS.has(ext)) {
    return `${file.name}: only images, PDF or Word files are allowed`;
  }
  if (!ignoreSize && file.size > Math.floor(limitMb * 1024 * 1024)) {
    return `${file.name} is larger than ${limitMb} MB`;
  }
  return null;
}

/**
 * Files from an <input type="file"> that pass the upload rules; a toast is
 * shown for each one left out.
 */
export function keepAllowedFiles(fileList, options) {
  const kept = [];
  for (const file of Array.from(fileList || [])) {
    const err = uploadFileError(file, options);
    if (err) toast.error(err);
    else kept.push(file);
  }
  return kept;
}

// "Preparing your photo…" pill. Not a toast: the app's ToastContainer has
// limit={1}, so a toast here would hold back the error toasts below.
function showPreparing(text) {
  if (typeof document === "undefined" || !document.body) return () => {};
  const el = document.createElement("div");
  el.setAttribute("role", "status");
  el.setAttribute("data-testid", "upload-preparing");
  el.textContent = text;
  el.style.cssText =
    "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2000;padding:8px 14px;border-radius:999px;background:rgba(28,26,23,.88);color:#fff;font-size:13px;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,.2);pointer-events:none";
  document.body.appendChild(el);
  return () => el.remove();
}

/**
 * Async picker helper (30 Nov 2026 memory fix): takes the files from an input
 * change event (or a list), clears the input so the browser lets go of them,
 * shrinks photos one at a time (utils/shrinkImage.js) and only then checks the
 * rules — a big phone photo is made small first instead of being refused.
 * Resolves to the files that may be uploaded; a toast for each one left out.
 */
export async function pickFiles(eventOrFiles, options = {}) {
  const input = eventOrFiles?.target;
  const list = Array.from((input ? input.files : eventOrFiles) || []);
  if (input) {
    try {
      input.value = "";
    } catch {
      /* read-only in some browsers */
    }
  }
  if (!list.length) return [];
  const slow = list.some((f) => isDrawableImage(f) && f.size > 3 * 1024 * 1024);
  const hidePreparing = slow ? showPreparing(list.length > 1 ? "Preparing your photos…" : "Preparing your photo…") : () => {};
  const kept = [];
  try {
    for (const original of list) {
      const typeErr = uploadFileError(original, { ...options, ignoreSize: true });
      if (typeErr) {
        toast.error(typeErr);
        continue;
      }
      // eslint-disable-next-line no-await-in-loop
      const file = await prepareImageFile(original);
      const err = uploadFileError(file, options);
      if (err) toast.error(err);
      else kept.push(file);
    }
  } finally {
    hidePreparing();
  }
  return kept;
}
