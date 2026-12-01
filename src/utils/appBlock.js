/**
 * Doc 17 — app version control + maintenance (web side).
 * Every API call sends X-Version-Control: yes + X-App-Platform: web (Services/api.jsx).
 * A reply with data.code === "APP_BLOCKED" (reason UPDATE_REQUIRED | MAINTENANCE) opens the
 * full-screen AppBlockedOverlay, which can't be closed.
 */
export const VERSION_HEADERS = {
  "X-Version-Control": "yes",
  "X-App-Platform": "web",
};

export const APP_BLOCKED_EVENT = "simba:app_blocked";
export const APP_UNBLOCKED_EVENT = "simba:app_unblocked";

/** The APP_BLOCKED details from an API reply body, or null. */
export function appBlockedFrom(body) {
  const data = body?.data;
  if (!data || data.code !== "APP_BLOCKED") return null;
  return {
    reason: data.reason === "MAINTENANCE" ? "MAINTENANCE" : "UPDATE_REQUIRED",
    title: data.title || (data.reason === "MAINTENANCE" ? "Under maintenance" : "Update required"),
    message: body.message || "",
    until: data.until || null,
    store_url: data.store_url || null,
  };
}

let current = null;

export function getAppBlocked() {
  return current;
}

export function emitAppBlocked(info) {
  current = info;
  window.dispatchEvent(new CustomEvent(APP_BLOCKED_EVENT, { detail: info }));
}

export function clearAppBlocked() {
  if (!current) return;
  current = null;
  window.dispatchEvent(new CustomEvent(APP_UNBLOCKED_EVENT));
}
