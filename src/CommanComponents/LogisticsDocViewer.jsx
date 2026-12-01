import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "react-bootstrap";
import "../Assets/css/logistics-doc-viewer.css";

/**
 * In-page document viewer (client item C, 30 Nov 2026): on Android an ownership
 * PDF opened as a raw link sat "loading" (Chrome / the installed app can't show
 * it in a tab). Now:
 * - images show here (pinch to zoom);
 * - PDFs are drawn page by page with pdf.js (lazy-loaded, worker in public/pdfjs);
 * - Word files and anything that can't be drawn get a clear Download / Open in
 *   new tab choice — never an endless loader.
 */
const PDF_TIMEOUT_MS = 25000;
const MAX_PAGES = 30;
// Canvas width cap: sharp text on phones without huge bitmaps (memory, item A)
const MAX_CANVAS_PX = 1400;

export function docKind(urlOrName) {
  const clean = String(urlOrName || "").split(/[?#]/)[0].toLowerCase();
  const ext = (clean.match(/\.([a-z0-9]+)$/) || [])[1] || "";
  if (ext === "pdf") return "pdf";
  if (["jpg", "jpeg", "png", "webp", "gif", "avif"].includes(ext)) return "image";
  if (ext === "doc" || ext === "docx") return "word";
  return "other";
}

const fileNameOf = (url, name) =>
  name || decodeURIComponent(String(url || "").split(/[?#]/)[0].split("/").pop() || "document").replace(/^\d+--/, "");

/** Saves the file under its own name; falls back to opening it. */
export async function downloadFile(url, fileName) {
  try {
    const res = await fetch(url, { credentials: "omit" });
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = fileName || "document";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

let pdfjsPromise = null;
function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf").then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = `${process.env.PUBLIC_URL || ""}/pdfjs/pdf.worker.min.js`;
      return lib;
    });
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
  }
  return pdfjsPromise;
}

function PdfPages({ url, onState }) {
  const boxRef = useRef(null);
  const [pages, setPages] = useState(0);
  const [shown, setShown] = useState(0);

  useEffect(() => {
    let alive = true;
    let doc = null;
    let task = null;
    const box = boxRef.current;
    const timer = setTimeout(() => {
      if (alive && !doc) onState({ phase: "error", why: "The document took too long to load." });
    }, PDF_TIMEOUT_MS);
    (async () => {
      try {
        onState({ phase: "loading" });
        const pdfjs = await loadPdfJs();
        task = pdfjs.getDocument({ url, withCredentials: false });
        doc = await task.promise;
        if (!alive) return;
        clearTimeout(timer);
        const total = doc.numPages;
        setPages(total);
        onState({ phase: "ready" });
        const width = Math.min(MAX_CANVAS_PX, Math.max(320, (box?.clientWidth || 360) * Math.min(window.devicePixelRatio || 1, 2)));
        for (let n = 1; n <= Math.min(total, MAX_PAGES); n += 1) {
          if (!alive) return;
          // eslint-disable-next-line no-await-in-loop
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: width / base.width });
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          canvas.className = "log-doc-viewer__page";
          canvas.setAttribute("data-testid", "doc-viewer-page");
          canvas.setAttribute("aria-label", `Page ${n} of ${total}`);
          // eslint-disable-next-line no-await-in-loop
          await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
          page.cleanup();
          if (!alive) return;
          box?.appendChild(canvas);
          setShown(n);
        }
      } catch (err) {
        clearTimeout(timer);
        if (alive) onState({ phase: "error", why: "This document couldn't be shown here." });
      }
    })();
    return () => {
      alive = false;
      clearTimeout(timer);
      if (box) {
        box.querySelectorAll("canvas").forEach((c) => {
          c.width = 0;
          c.height = 0;
        });
        box.innerHTML = "";
      }
      if (task) task.destroy().catch(() => {});
    };
  }, [url, onState]);

  return (
    <>
      <div ref={boxRef} className="log-doc-viewer__pages" />
      {pages ? (
        <p className="log-doc-viewer__count" data-testid="doc-viewer-count">
          {shown < Math.min(pages, MAX_PAGES) ? `Showing page ${shown} of ${pages}…` : `${pages} page${pages === 1 ? "" : "s"}`}
          {pages > MAX_PAGES ? ` — the first ${MAX_PAGES} are shown; download it to see all.` : ""}
        </p>
      ) : null}
    </>
  );
}

export default function LogisticsDocViewer({ show, onHide, url, name, title }) {
  const fileName = fileNameOf(url, name);
  const kind = docKind(url) === "other" ? docKind(name) : docKind(url);
  const [state, setState] = useState({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);
  const onState = useCallback((s) => setState(s), []);

  useEffect(() => {
    if (show) setState({ phase: kind === "pdf" || kind === "image" ? "loading" : "fallback" });
  }, [show, kind, url]);

  const actions = (
    <div className="log-doc-viewer__actions">
      <a
        className="logistics-cta logistics-cta--primary"
        href={url}
        download={fileName}
        data-testid="doc-viewer-download"
        onClick={(e) => {
          // `download` is ignored for files on another domain (the API) — fetch and save instead
          e.preventDefault();
          downloadFile(url, fileName);
        }}
      >
        Download
      </a>
      <a className="logistics-cta logistics-cta--ghost" href={url} target="_blank" rel="noreferrer" data-testid="doc-viewer-newtab">
        Open in new tab
      </a>
    </div>
  );

  return (
    <Modal
      show={show}
      onHide={onHide}
      centered
      size="lg"
      fullscreen="sm-down"
      dialogClassName="log-doc-viewer"
      // Above the sticky app bar (z-index 1100), so the title and × always show on phones
      className="log-doc-viewer-modal"
      backdropClassName="log-doc-viewer-backdrop"
      data-testid="doc-viewer"
    >
      <Modal.Header closeButton>
        <Modal.Title>
          {title || "Document"}
          <small className="log-doc-viewer__name">{fileName}</small>
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {kind === "image" ? (
          <div className="log-doc-viewer__image">
            {state.phase === "loading" ? <div className="log-doc-viewer__spinner" role="status" aria-label="Loading" /> : null}
            {state.phase === "error" ? null : (
              <img
                src={url}
                alt={title || fileName}
                data-testid="doc-viewer-image"
                onLoad={() => setState({ phase: "ready" })}
                onError={() => setState({ phase: "error", why: "This image couldn't be loaded." })}
              />
            )}
          </div>
        ) : null}
        {kind === "pdf" && state.phase !== "error" ? (
          <>
            {state.phase === "loading" ? (
              <div className="log-doc-viewer__loading" role="status">
                <div className="log-doc-viewer__spinner" aria-hidden="true" />
                Opening the document…
              </div>
            ) : null}
            <PdfPages key={`${url}#${attempt}`} url={url} onState={onState} />
          </>
        ) : null}
        {state.phase === "error" ? (
          <div className="log-doc-viewer__fallback" role="alert" data-testid="doc-viewer-error">
            <p>{state.why || "This document couldn't be shown here."} You can download it or open it in a new tab instead.</p>
            {kind === "pdf" || kind === "image" ? (
              <button
                type="button"
                className="logistics-cta logistics-cta--ghost"
                onClick={() => {
                  setState({ phase: "loading" });
                  setAttempt((n) => n + 1);
                }}
              >
                Try again
              </button>
            ) : null}
          </div>
        ) : null}
        {state.phase === "fallback" ? (
          <div className="log-doc-viewer__fallback" data-testid="doc-viewer-fallback">
            <p>
              {kind === "word"
                ? "Word documents can't be shown in the browser. Download it to open it in Word or Google Docs on your phone."
                : "This file can't be shown here. Download it or open it in a new tab."}
            </p>
          </div>
        ) : null}
      </Modal.Body>
      <Modal.Footer>{actions}</Modal.Footer>
    </Modal>
  );
}

/**
 * Link that opens a document in the viewer. Keeps a real href, so a middle-click
 * / Ctrl-click still opens it in a new tab on a computer.
 */
export function LogisticsDocLink({ url, name, title, className = "", children, testId = "doc-open", ...rest }) {
  const [open, setOpen] = useState(false);
  if (!url) return null;
  return (
    <>
      <a
        {...rest}
        className={className}
        href={url}
        target="_blank"
        rel="noreferrer"
        data-testid={testId}
        onClick={(e) => {
          if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        {children}
      </a>
      {open ? <LogisticsDocViewer show={open} onHide={() => setOpen(false)} url={url} name={name} title={title} /> : null}
    </>
  );
}
