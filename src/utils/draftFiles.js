import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Form drafts that survive the page being closed by the phone.
 *
 * 30 Nov 2026 (client, Samsung S23+ in WhatsApp): Android closed the browser
 * page while the camera / gallery was open, so everything picked was lost.
 * Text fields go to localStorage, picked (already shrunk) files to IndexedDB —
 * localStorage can't hold files. Everything is keyed by form name and is
 * cleared when the form is sent or cancelled.
 */
const DB_NAME = "simbatasker_form_drafts";
const STORE = "files";
const FIELDS_PREFIX = "formDraft:";
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000; // drafts older than 3 days are dropped

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("no indexedDB"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(mode, work) {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, mode);
    const result = work(tx.objectStore(STORE));
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return result;
  } finally {
    db.close();
  }
}

const fileKey = (form, field) => `${form}::${field}`;

/** IndexedDB can't always store File objects (older Safari) — keep plain blobs + name. */
function pack(file) {
  if (!file) return null;
  return { blob: file.slice(0, file.size, file.type), name: file.name, type: file.type, lastModified: file.lastModified || Date.now(), savedAt: Date.now() };
}

function unpack(entry) {
  if (!entry?.blob) return null;
  return new File([entry.blob], entry.name || "file", { type: entry.type || entry.blob.type, lastModified: entry.lastModified });
}

/** Saves (or with null / [] removes) the file(s) of one field. */
export async function saveDraftFiles(form, field, files) {
  try {
    const list = (Array.isArray(files) ? files : [files]).filter(Boolean);
    await withStore("readwrite", (store) => {
      if (!list.length) store.delete(fileKey(form, field));
      else store.put({ many: Array.isArray(files), items: list.map(pack) }, fileKey(form, field));
    });
  } catch {
    /* storage full / private mode — the form still works, it just isn't kept */
  }
}

/** { field: File | File[] } for one form. */
export async function loadDraftFiles(form) {
  const out = {};
  try {
    const prefix = `${form}::`;
    let keysReq;
    let valsReq;
    await withStore("readonly", (store) => {
      keysReq = store.getAllKeys();
      valsReq = store.getAll();
    });
    const keys = keysReq.result || [];
    const vals = valsReq.result || [];
    keys.forEach((k, i) => {
      if (typeof k !== "string" || !k.startsWith(prefix)) return;
      const entry = vals[i];
      const items = (entry?.items || []).filter((it) => it && Date.now() - (it.savedAt || 0) < MAX_AGE_MS).map(unpack).filter(Boolean);
      if (!items.length) return;
      out[k.slice(prefix.length)] = entry.many ? items : items[0];
    });
  } catch {
    /* nothing kept */
  }
  return out;
}

export async function clearDraftFiles(form) {
  try {
    const prefix = `${form}::`;
    await withStore("readwrite", (store) => {
      const req = store.getAllKeys();
      req.onsuccess = () => {
        (req.result || []).forEach((k) => {
          if (typeof k === "string" && k.startsWith(prefix)) store.delete(k);
        });
      };
    });
  } catch {
    /* ignore */
  }
}

/** Text part of a draft (never passwords — callers leave them out). */
export function saveDraftFields(form, values) {
  try {
    localStorage.setItem(FIELDS_PREFIX + form, JSON.stringify({ savedAt: Date.now(), values }));
  } catch {
    /* ignore */
  }
}

export function loadDraftFields(form) {
  try {
    const raw = localStorage.getItem(FIELDS_PREFIX + form);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - (parsed.savedAt || 0) > MAX_AGE_MS) {
      localStorage.removeItem(FIELDS_PREFIX + form);
      return null;
    }
    return parsed.values || null;
  } catch {
    return null;
  }
}

export function clearDraftFields(form) {
  try {
    localStorage.removeItem(FIELDS_PREFIX + form);
  } catch {
    /* ignore */
  }
}

export async function clearFormDraft(form) {
  clearDraftFields(form);
  await clearDraftFiles(form);
}

/**
 * Keeps one form's picked files in IndexedDB.
 * - `restore(apply)` once on mount: apply({ field: File | File[] }) with what was kept;
 * - `keep(field, fileOrFiles)` after every pick / remove;
 * - `clear()` after the form is sent or cancelled.
 * Pass form = null to switch it off (e.g. when editing an existing record).
 */
export function useDraftFiles(form) {
  const [restored, setRestored] = useState(false);
  const formRef = useRef(form);
  formRef.current = form;

  const keep = useCallback((field, files) => {
    if (!formRef.current) return;
    saveDraftFiles(formRef.current, field, files);
  }, []);

  const clear = useCallback(() => (formRef.current ? clearDraftFiles(formRef.current) : Promise.resolve()), []);

  const restore = useCallback(async (apply) => {
    if (!formRef.current) return {};
    const files = await loadDraftFiles(formRef.current);
    if (Object.keys(files).length) {
      apply(files);
      setRestored(true);
    }
    return files;
  }, []);

  return { keep, clear, restore, restored };
}

/** Object URL for one file, revoked when the file changes or the component goes. */
export function useObjectUrl(file) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file || typeof file === "string") {
      setUrl(typeof file === "string" ? file : "");
      return undefined;
    }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}

/** Revokes blob: URLs (strings or { url } items) — use when previews are removed. */
export function revokeUrls(items) {
  (Array.isArray(items) ? items : [items]).forEach((it) => {
    const u = typeof it === "string" ? it : it?.url;
    if (typeof u === "string" && u.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        /* ignore */
      }
    }
  });
}

const isFileLike = (v) => typeof Blob !== "undefined" && v instanceof Blob;

/**
 * Splits a form value into plain JSON (files replaced by null, blob: URLs
 * dropped) and { "path.to.file": File }.
 */
export function splitFiles(value, path = "", files = {}) {
  if (isFileLike(value)) {
    files[path] = value;
    return { plain: null, files };
  }
  if (Array.isArray(value)) {
    const plain = value.map((v, i) => splitFiles(v, path ? `${path}.${i}` : String(i), files).plain);
    return { plain, files };
  }
  if (value && typeof value === "object") {
    const plain = {};
    Object.entries(value).forEach(([k, v]) => {
      if (typeof v === "string" && v.startsWith("blob:")) {
        plain[k] = "";
        return;
      }
      plain[k] = splitFiles(v, path ? `${path}.${k}` : k, files).plain;
    });
    return { plain, files };
  }
  return { plain: value, files };
}

/** Puts files back at their paths (inverse of splitFiles). */
export function mergeFiles(plain, files) {
  const out = JSON.parse(JSON.stringify(plain ?? null));
  Object.entries(files || {}).forEach(([path, file]) => {
    const keys = path.split(".");
    let node = out;
    for (let i = 0; i < keys.length - 1; i += 1) {
      if (node == null || typeof node !== "object") return;
      node = node[keys[i]];
    }
    if (node && typeof node === "object") node[keys[keys.length - 1]] = file;
  });
  return out;
}

/**
 * Whole-form draft (30 Nov 2026): text in localStorage, files in IndexedDB,
 * saved while the user works so a page closed by the phone loses nothing.
 * - enabled: false → nothing saved or restored (e.g. editing a saved record);
 * - onRestore(values) once, when a draft was found;
 * - isEmpty(values): true → no draft kept (an untouched or reset form);
 * - clear() after the form is saved or cancelled.
 * Files are only written again when the set of files changes.
 */
export function useFormDraft(form, values, { enabled = true, onRestore, isEmpty } = {}) {
  const [restored, setRestored] = useState(false);
  const lastFilesRef = useRef(null);
  const readyRef = useRef(false);
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  const isEmptyRef = useRef(isEmpty);
  isEmptyRef.current = isEmpty;

  useEffect(() => {
    readyRef.current = false;
    if (!enabled || !form) return undefined;
    let alive = true;
    (async () => {
      const plain = loadDraftFields(form);
      const files = plain ? await loadDraftFiles(form) : {};
      if (!alive) return;
      if (plain) {
        lastFilesRef.current = files;
        onRestoreRef.current?.(mergeFiles(plain, files));
        setRestored(true);
      }
      readyRef.current = true;
    })();
    return () => {
      alive = false;
    };
  }, [form, enabled]);

  useEffect(() => {
    if (!enabled || !form) return undefined;
    const t = setTimeout(() => {
      if (!readyRef.current) return;
      // Nothing entered yet (or just reset) — keep no draft
      if (isEmptyRef.current?.(values)) {
        clearDraftFields(form);
        if (lastFilesRef.current && Object.keys(lastFilesRef.current).length) clearDraftFiles(form);
        lastFilesRef.current = {};
        return;
      }
      const { plain, files } = splitFiles(values);
      saveDraftFields(form, plain);
      const last = lastFilesRef.current || {};
      const same =
        Object.keys(files).length === Object.keys(last).length &&
        Object.entries(files).every(([k, f]) => last[k] === f);
      if (same) return;
      lastFilesRef.current = files;
      (async () => {
        await clearDraftFiles(form);
        for (const [path, file] of Object.entries(files)) {
          // eslint-disable-next-line no-await-in-loop
          await saveDraftFiles(form, path, file);
        }
      })();
    }, 500);
    return () => clearTimeout(t);
  }, [form, values, enabled]);

  const clear = useCallback(async () => {
    // Stop saves while clearing, so an in-flight save can't bring the draft back
    readyRef.current = false;
    lastFilesRef.current = null;
    if (form) await clearFormDraft(form);
    readyRef.current = true;
  }, [form]);

  return { restored, clear };
}
