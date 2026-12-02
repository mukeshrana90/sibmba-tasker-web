/**
 * Document expiry status (mirrors backend utils/logistics/docCompliance.js).
 * Day rule (Africa/Harare): valid through the expiry day ("Expires today"),
 * expired from the next day. Expiry is stored as UTC midnight of the picked
 * YYYY-MM-DD, so it is compared as a calendar date.
 */
export const ASSET_COMPLIANCE_TYPES = ["insurance", "rego", "roadworthy", "taxi_permit"];
export const OPERATOR_COMPLIANCE_TYPES = ["licence", "medical"];
/**
 * 27 Nov 2026 (client): Zimbabwe driving licences are mostly open-ended; only commercial
 * drivers have a retest date. Licence copies carry licence_category: "ordinary" (no date)
 * or "commercial" (retest / expiry date required). Mirrors backend licenceCategoryOf.
 */
export const LICENCE_CATEGORIES = [
  { value: "ordinary", label: "Ordinary", hint: "No expiry" },
  { value: "commercial", label: "Commercial", hint: "Has a retest date" },
];
export function licenceCategoryOf(category, expires) {
  const v = String(category || "").toLowerCase();
  if (v === "ordinary" || v === "commercial") return v;
  return expiryYmd(expires) ? "commercial" : "ordinary";
}
/** Must this operator document carry an expiry? (`entry` = { licence_category, expires }) */
export function operatorDocNeedsExpiry(type, entry) {
  if (!OPERATOR_COMPLIANCE_TYPES.includes(type)) return false;
  if (type === "licence") return licenceCategoryOf(entry?.licence_category, entry?.expires) === "commercial";
  return true;
}
/** Date label: a commercial licence names its retest date. */
export function expiryLabelFor(type) {
  return type === "licence" ? "Retest / expiry date" : "Expiry date";
}
export const REMINDER_HINT = "Reminders go to you and the operator 30, 14, 7 and 1 days before expiry.";

const DAY = 86400000;

function harareTodayYmd(now = Date.now()) {
  return new Date(now + 2 * 3600000).toISOString().slice(0, 10);
}

export function expiryYmd(expires) {
  if (!expires) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(expires))) return String(expires);
  const d = new Date(expires);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function fmtExpiry(expires) {
  const ymd = expiryYmd(expires);
  if (!ymd) return "";
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** { status: valid | expiring | today | expired | no_expiry, days_left } */
export function docExpiryStatus(expires, now = Date.now()) {
  const ymd = expiryYmd(expires);
  if (!ymd) return { status: "no_expiry", days_left: null };
  const left = Math.round((Date.parse(`${ymd}T00:00:00Z`) - Date.parse(`${harareTodayYmd(now)}T00:00:00Z`)) / DAY);
  if (left < 0) return { status: "expired", days_left: left };
  if (left === 0) return { status: "today", days_left: 0 };
  if (left <= 30) return { status: "expiring", days_left: left };
  return { status: "valid", days_left: left };
}

/** Chip text + tone for a document's expiry. */
export function docExpiryChip(expires) {
  const { status, days_left } = docExpiryStatus(expires);
  if (status === "no_expiry") return { label: "No expiry set", tone: "muted", status };
  if (status === "expired") return { label: `Expired ${fmtExpiry(expires)}`, tone: "closed", status };
  if (status === "today") return { label: "Expires today", tone: "progress", status };
  if (status === "expiring") {
    return { label: `Expires in ${days_left} day${days_left === 1 ? "" : "s"}`, tone: "progress", status };
  }
  return { label: `Valid until ${fmtExpiry(expires)}`, tone: "done", status };
}

/** "YYYY-MM-DD" of tomorrow in Harare — the earliest expiry a new document may have (v2.7.49). */
export function tomorrowYmd(now = Date.now()) {
  return new Date(Date.parse(`${harareTodayYmd(now)}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
}

/**
 * v2.7.66 client rules — only compulsory items block work:
 *  - road units: Road licence (ZINARA)
 *  - equipment: at least one verified document of any type
 *  - operators and self-operating owners: verified face photo (not a document)
 * Roadworthy is optional. A problem with an optional document only warns the owner.
 * 12 Nov 2026: the driving / plant licence is compulsory again for operators and
 * self-operating owners (verified, in date).
 */
export const OPERATOR_BLOCKING_TYPES = ["licence"];

export function assetBlockingTypes(kind) {
  return kind === "equipment" || kind === "plant" ? [] : ["rego"];
}

/** Short role of a document under the rules above (shown next to its label). */
export function docRuleHint(type, { kind = "vehicle", redPlate = false, operator = false } = {}) {
  if (operator) {
    if (type === "licence") return "Required to go live";
    if (type === "medical") return "Optional";
    return "Supporting document";
  }
  if (assetBlockingTypes(kind, redPlate).includes(type)) {
    return "Required to take work";
  }
  if (kind === "equipment" || kind === "plant") return "At least one verified document is required";
  return "Optional — supporting document";
}

/**
 * v2.7.82 (client item D): days before expiry the owner can upload the renewal
 * (backend .env LOGISTICS_DOC_REPLACE_WINDOW_DAYS → session config.documents).
 */
let replaceWindowDays = 30;
export function setReplaceWindowDays(n) {
  const v = Number(n);
  if (Number.isFinite(v) && v >= 0) replaceWindowDays = Math.floor(v);
}
export function getReplaceWindowDays() {
  return replaceWindowDays;
}

/** Inside the renewal window: in date, expiring within replace_window_days (or today). */
export function docInRenewalWindow(doc, now = Date.now()) {
  const { status, days_left } = docExpiryStatus(doc?.expires, now);
  if (status === "no_expiry" || status === "expired") return false;
  return days_left <= replaceWindowDays;
}

/**
 * v2.7.82: copies of one document that wait as a renewal carry `replaces` (the
 * _id of the current copy). Returns the current copies only, each with
 * `replacement` (the waiting / rejected renewal) when there is one.
 */
export function attachReplacements(docs) {
  const list = (Array.isArray(docs) ? docs : []).filter(Boolean);
  const reps = list.filter((d) => d.replaces);
  return list
    .filter((d) => !d.replaces)
    .map((d) => {
      const rep = reps.find((r) => String(r.replaces) === String(d._id));
      if (!rep) return d;
      return {
        ...d,
        replacement: {
          _id: rep._id,
          status: rep.review?.status || "pending",
          expires: rep.expires || null,
          reason: rep.review?.reason || "",
          name: rep.name || "",
          url: rep.url || "",
          licence_category: rep.licence_category || null,
        },
      };
    });
}

/**
 * Item 18 + v2.7.82: a document on file that has to be replaced — rejected,
 * past its expiry, or inside the renewal window (verified or not checked yet) —
 * and has no renewal waiting.
 */
export function docNeedsReplace(doc) {
  if (!doc) return false;
  const rep = doc.replacement;
  if (rep && rep.status !== "rejected") return false;
  return (
    doc.review?.status === "rejected" ||
    docExpiryStatus(doc.expires).status === "expired" ||
    // 1 Dec 2026 (client): a copy that's not checked yet also gets "Upload renewal"
    // (with the calendar) once it's close to expiry — not only verified copies.
    (doc.review?.status !== "rejected" && docInRenewalWindow(doc)) ||
    rep?.status === "rejected"
  );
}

/** Chip for the Simba document check (review), or null when not checked yet / old upload. */
export function docReviewChip(review) {
  const s = review?.status;
  if (s === "pending") return { label: "Pending Simba Tasker check", tone: "progress" };
  if (s === "verified") return { label: "Verified by Simba Tasker", tone: "done" };
  if (s === "rejected") return { label: `Rejected${review.reason ? `: ${review.reason}` : ""}`, tone: "closed" };
  return null;
}
