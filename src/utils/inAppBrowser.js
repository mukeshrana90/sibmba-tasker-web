/**
 * In-app browsers (WhatsApp, Facebook, Instagram, Messenger, plain Android
 * WebViews) get much less memory than Chrome. When the camera or the gallery
 * opens from them, Android often closes the page ("couldn't complete the
 * previous operation due to low memory" — client report 30 Nov 2026).
 */
const IN_APP_PATTERNS = [
  { name: "WhatsApp", re: /WhatsApp/i },
  { name: "Facebook", re: /FBAN|FBAV|FB_IAB|FBIOS/i },
  { name: "Messenger", re: /Messenger|MESSENGER/ },
  { name: "Instagram", re: /Instagram/i },
  { name: "Telegram", re: /Telegram/i },
  { name: "TikTok", re: /musical_ly|BytedanceWebview|TikTok/i },
  { name: "Snapchat", re: /Snapchat/i },
  { name: "LinkedIn", re: /LinkedInApp/i },
];

function ua() {
  return typeof navigator === "undefined" ? "" : navigator.userAgent || "";
}

/** Name of the app whose in-app browser this is ("WhatsApp", …), "" for a normal browser. */
export function inAppBrowserName(userAgent = ua()) {
  const hit = IN_APP_PATTERNS.find((p) => p.re.test(userAgent));
  if (hit) return hit.name;
  // Android WebView marker ("; wv)") — an app showing the page, not Chrome itself
  if (/Android/i.test(userAgent) && /;\s?wv\)/i.test(userAgent)) return "app";
  return "";
}

export function isInAppBrowser(userAgent = ua()) {
  return Boolean(inAppBrowserName(userAgent));
}

export function isAndroid(userAgent = ua()) {
  return /Android/i.test(userAgent);
}

/** intent:// link that opens the current page in Chrome on Android. */
export function chromeIntentUrl(href = typeof window === "undefined" ? "" : window.location.href) {
  try {
    const url = new URL(href);
    const scheme = url.protocol.replace(":", "");
    return `intent://${url.host}${url.pathname}${url.search}${url.hash}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(href)};end`;
  } catch {
    return href;
  }
}

/** Weak device or in-app browser: keep photos smaller and memory lower. */
export function isLowMemoryDevice() {
  if (isInAppBrowser()) return true;
  const mem = typeof navigator === "undefined" ? undefined : navigator.deviceMemory;
  return typeof mem === "number" && mem > 0 && mem <= 4;
}
