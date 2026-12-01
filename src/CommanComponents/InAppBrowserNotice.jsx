import { useState } from "react";
import { toast } from "react-toastify";
import "../Assets/css/logistics-face-camera.css";
import { chromeIntentUrl, inAppBrowserName, isAndroid } from "../utils/inAppBrowser";

const DISMISS_KEY = "inAppNoticeDismissed";

/**
 * Light banner on upload pages opened inside WhatsApp / Facebook / Instagram…
 * (30 Nov 2026): those in-app browsers have little memory and Android may close
 * the page when the camera or gallery opens. Never blocks the user.
 */
export default function InAppBrowserNotice({ className = "" }) {
  const app = inAppBrowserName();
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });
  if (!app || hidden) return null;

  const where = app === "app" ? "inside another app" : `inside ${app}`;
  const copy = async () => {
    const href = window.location.href;
    try {
      await navigator.clipboard.writeText(href);
      toast.success("Link copied — paste it in Chrome");
    } catch {
      window.prompt("Copy this link and open it in Chrome:", href);
    }
  };
  const close = () => {
    setHidden(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignore */
    }
  };

  return (
    <div className={`log-inapp-notice${className ? ` ${className}` : ""}`} role="note" data-testid="inapp-notice">
      <p>
        This page is open {where}. Uploading photos works best in Chrome — your phone may close this window when the
        camera opens. Anything you have entered is kept.
      </p>
      <div className="log-inapp-notice__actions">
        {isAndroid() ? (
          <a href={chromeIntentUrl()} data-testid="inapp-open-chrome">
            Open in Chrome
          </a>
        ) : null}
        <button type="button" onClick={copy} data-testid="inapp-copy-link">
          Copy link
        </button>
      </div>
      <button type="button" className="log-inapp-notice__close" onClick={close} aria-label="Hide this message">
        ×
      </button>
    </div>
  );
}
