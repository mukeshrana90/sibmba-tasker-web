import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Api from "../Services/api";
import {
  APP_BLOCKED_EVENT,
  APP_UNBLOCKED_EVENT,
  clearAppBlocked,
  getAppBlocked,
} from "../utils/appBlock";
import "./AppBlockedOverlay.css";

const RECHECK_MS = 60 * 1000;

/** GET /api/app/status — APP_BLOCKED while maintenance is on, ok otherwise. */
async function checkStatus() {
  const res = await Api.get("/app/status", { skipErrorToast: true, skipAuthRedirect: true });
  const body = res?.data;
  if (body?.success && body?.data?.ok) clearAppBlocked();
  return body;
}

function formatUntil(until) {
  if (!until) return "";
  const d = new Date(until);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/**
 * Doc 17 — full-screen overlay for APP_BLOCKED (maintenance / update required).
 * No close button, Esc or backdrop click; the page behind is inert and can't scroll.
 * Maintenance clears on "Try again" or the 60-second re-check once the admin turns it off.
 */
export default function AppBlockedOverlay() {
  const [info, setInfo] = useState(getAppBlocked());
  const [checking, setChecking] = useState(false);
  const buttonRef = useRef(null);

  useEffect(() => {
    const onBlocked = (e) => setInfo(e.detail);
    const onClear = () => setInfo(null);
    window.addEventListener(APP_BLOCKED_EVENT, onBlocked);
    window.addEventListener(APP_UNBLOCKED_EVENT, onClear);
    // check on load and whenever the tab comes back (maintenance may have started meanwhile)
    checkStatus().catch(() => {});
    const onVisible = () => {
      if (document.visibilityState === "visible") checkStatus().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(APP_BLOCKED_EVENT, onBlocked);
      window.removeEventListener(APP_UNBLOCKED_EVENT, onClear);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // lock the page behind while blocked
  useEffect(() => {
    if (!info) return undefined;
    const root = document.getElementById("root");
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (root) {
      root.setAttribute("inert", "");
      root.setAttribute("aria-hidden", "true");
    }
    buttonRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      if (root) {
        root.removeAttribute("inert");
        root.removeAttribute("aria-hidden");
      }
    };
  }, [info]);

  // maintenance: re-check every minute
  useEffect(() => {
    if (!info || info.reason !== "MAINTENANCE") return undefined;
    const t = setInterval(() => checkStatus().catch(() => {}), RECHECK_MS);
    return () => clearInterval(t);
  }, [info]);

  const tryAgain = useCallback(async () => {
    setChecking(true);
    try {
      const body = await checkStatus();
      if (body?.success && body?.data?.ok) window.location.reload();
    } catch {
      /* stays blocked */
    } finally {
      setChecking(false);
    }
  }, []);

  if (!info) return null;
  const maintenance = info.reason === "MAINTENANCE";
  const until = maintenance ? formatUntil(info.until) : "";

  return createPortal(
    <div
      className="app-blocked"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="app-blocked-title"
      aria-describedby="app-blocked-message"
      data-testid="app-blocked-overlay"
      data-reason={info.reason}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.preventDefault();
      }}
    >
      <div className="app-blocked__card">
        <div className={`app-blocked__icon ${maintenance ? "is-maintenance" : "is-update"}`} aria-hidden="true">
          {maintenance ? (
            <svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
          )}
        </div>
        <h2 id="app-blocked-title" className="app-blocked__title">{info.title}</h2>
        <p id="app-blocked-message" className="app-blocked__message">{info.message}</p>
        {until ? <p className="app-blocked__until">Expected back: <strong>{until}</strong></p> : null}
        {maintenance ? (
          <button ref={buttonRef} type="button" className="app-blocked__btn" onClick={tryAgain} disabled={checking}>
            {checking ? "Checking…" : "Try again"}
          </button>
        ) : (
          <button ref={buttonRef} type="button" className="app-blocked__btn" onClick={() => window.location.reload()}>
            Update now
          </button>
        )}
        {maintenance ? <p className="app-blocked__hint">This page checks again every minute.</p> : null}
      </div>
    </div>,
    document.body
  );
}
