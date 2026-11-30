import { useState } from "react";
import { DOC_ACCEPT, keepAllowedFiles } from "../utils/uploadLimits";
import { docNeedsReplace, tomorrowYmd } from "../utils/docExpiry";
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

  return (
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
        onChange={(e) => {
          const [f] = keepAllowedFiles(e.target.files);
          e.target.value = "";
          if (!f) return;
          if (needsExpiry) setFile(f);
          else send(f, "");
        }}
      />
      {busy ? "Uploading…" : "Replace document"}
    </label>
  );
}

/** Line under a document: "Optional — …" warning from the API (only compulsory documents block). */
export function DocWarning({ doc }) {
  if (!doc?.warning) return null;
  return <small className="log-doc-row__warn" data-testid="doc-warning">{doc.warning}</small>;
}
