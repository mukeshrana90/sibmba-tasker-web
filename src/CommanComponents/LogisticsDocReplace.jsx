import { useState } from "react";
import { DOC_ACCEPT, pickFiles } from "../utils/uploadLimits";
import LogisticsCameraButton from "./LogisticsCameraButton";
import { docExpiryStatus, docNeedsReplace, fmtExpiry, tomorrowYmd } from "../utils/docExpiry";
import { LogisticsDocLink } from "./LogisticsDocViewer";
import LogisticsDateInput from "./LogisticsDateInput";
import LogisticsLicenceCategory from "./LogisticsLicenceCategory";

/**
 * Item 18: one-tap "Replace document" on a rejected or expired document. Picks
 * the file, asks for the new expiry date when the type has one, then uploads
 * only that file (it goes back to Pending check).
 * onUpload(file, expires) resolves true when saved.
 */
export default function LogisticsDocReplace({ doc, type, label, needsExpiry = false, licenceCategory, onUpload }) {
  const [file, setFile] = useState(null);
  const [expires, setExpires] = useState("");
  // 27 Nov 2026: a licence asks Ordinary (no date) / Commercial (retest date)
  const isLicence = type === "licence";
  const [category, setCategory] = useState(licenceCategory || "ordinary");
  const dateNeeded = isLicence ? category === "commercial" : needsExpiry;
  const [busy, setBusy] = useState(false);

  if (!docNeedsReplace(doc)) return null;
  // v2.7.82 (client item D): a Verified copy still in date is renewed, not replaced —
  // it keeps counting until Simba Tasker verifies the new one
  const renewal =
    doc?.review?.status === "verified" && !["expired", "no_expiry"].includes(docExpiryStatus(doc?.expires).status);
  const keepsNote = renewal ? (
    <p className="log-hint log-doc-replace__keeps" data-testid="doc-renewal-keeps">
      Your current copy stays valid until {fmtExpiry(doc.expires)} while Simba Tasker checks the new one — nothing stops.
    </p>
  ) : null;

  const send = async (f, date) => {
    setBusy(true);
    try {
      const ok = await onUpload(f, date, isLicence ? category : undefined);
      if (ok) {
        setFile(null);
        setExpires("");
      }
    } finally {
      setBusy(false);
    }
  };

  if (file) {
    return (
      <div className="log-doc-replace__confirm" data-testid="doc-replace-confirm">
        {keepsNote}
        <p className="log-hint">
          {file.name}
          {dateNeeded ? ` · pick the ${isLicence ? "retest" : String(label || "document").toLowerCase() + " expiry"} date` : ""}
        </p>
        {isLicence ? (
          <LogisticsLicenceCategory
            value={category}
            onChange={(c) => {
              setCategory(c);
              if (c === "ordinary") setExpires("");
            }}
          />
        ) : null}
        {dateNeeded ? (
          <LogisticsDateInput
            pickerOnly
            expiry
            value={expires}
            min={tomorrowYmd()}
            onChange={(e) => setExpires(e.target.value)}
          />
        ) : null}
        <div className="log-doc-replace__btns">
          <button
            type="button"
            className="logistics-cta logistics-cta--primary"
            data-testid="doc-replace-upload"
            disabled={busy || (dateNeeded && !expires)}
            onClick={() => send(file, dateNeeded ? expires : "")}
          >
            {busy ? "Uploading…" : "Upload"}
          </button>
          <button
            type="button"
            className="logistics-cta logistics-cta--ghost"
            disabled={busy}
            onClick={() => setFile(null)}
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const picked = (f) => {
    if (!f) return;
    if (needsExpiry) setFile(f);
    else send(f, "");
  };

  return (
    <>
    <label
      className={`logistics-cta logistics-cta--primary log-doc-replace${busy ? " is-busy" : ""}`}
      data-testid="doc-replace"
      data-doc-type={type}
    >
      <input
        type="file"
        accept={DOC_ACCEPT}
        hidden
        disabled={busy}
        onChange={async (e) => {
          const [f] = await pickFiles(e);
          picked(f);
        }}
      />
      {busy ? "Uploading…" : renewal ? "Upload renewal" : "Replace document"}
    </label>
    <LogisticsCameraButton
      iconOnly
      label="Take a photo of the document"
      title={label || "Document"}
      fileName={`${type || "document"}.jpg`}
      disabled={busy}
      testId="doc-replace-camera"
      onCapture={picked}
    />
    </>
  );
}

/**
 * v2.7.82 (client item D): the renewal waiting under a current document —
 * "Renewal uploaded · waiting for Simba Tasker's check" (current copy still counts),
 * or the rejection reason (the Replace button shows again).
 */
export function DocRenewalNote({ doc, urlOf = (u) => u, label = "Document" }) {
  const rep = doc?.replacement;
  if (!rep) return null;
  const rejected = rep.status === "rejected";
  const href = rep.url ? urlOf(rep.url) || rep.url : "";
  return (
    <div className={`log-doc-renewal${rejected ? " log-doc-renewal--rejected" : ""}`} data-testid="doc-renewal" data-status={rep.status}>
      <div className="log-doc-renewal__row">
        <b>{rejected ? "Renewal rejected" : "Renewal uploaded — waiting for Simba Tasker's check"}</b>
        {href ? (
          <LogisticsDocLink url={href} name={rep.name} title={`${label} (renewal)`} testId="doc-renewal-open">
            View
          </LogisticsDocLink>
        ) : null}
      </div>
      {rejected ? (
        <span>{rep.reason ? `Reason: ${rep.reason}. ` : ""}Upload a valid copy — the current one counts until it expires.</span>
      ) : (
        <span>
          {rep.expires ? `New expiry ${fmtExpiry(rep.expires)}. ` : ""}
          {doc?.expires ? `The current copy keeps counting until ${fmtExpiry(doc.expires)}.` : "The current copy keeps counting meanwhile."}
        </span>
      )}
    </div>
  );
}

/** Line under a document: "Optional — …" warning from the API (only compulsory documents block). */
export function DocWarning({ doc }) {
  if (!doc?.warning) return null;
  return <small className="log-doc-row__warn" data-testid="doc-warning">{doc.warning}</small>;
}
