import { buildPublicAssetUrl } from "../utils/ImagePath";
import {
  docExpiryChip,
  expiryLabelFor,
  licenceCategoryOf,
  operatorDocNeedsExpiry,
  docReviewChip,
  docRuleHint,
  fmtExpiry,
  tomorrowYmd,
} from "../utils/docExpiry";
import { DOC_ACCEPT, pickFiles } from "../utils/uploadLimits";
import LogisticsCameraButton from "./LogisticsCameraButton";
import LogisticsDateInput from "./LogisticsDateInput";
import LogisticsDocReplace, { DocRenewalNote, DocWarning } from "./LogisticsDocReplace";
import { LogisticsDocLink } from "./LogisticsDocViewer";
import LogisticsLicenceCategory from "./LogisticsLicenceCategory";

export function publicUrl(path) {
  if (!path) return null;
  let normalized = String(path).replace(/\\/g, "/").trim();
  if (!normalized || normalized === "undefined" || normalized === "null") {
    return null;
  }
  if (normalized.startsWith("http") || normalized.startsWith("blob:")) {
    return normalized;
  }
  const absPublic = normalized.indexOf("/public/");
  if (absPublic !== -1) {
    normalized = normalized.slice(absPublic + "/public".length);
  } else if (normalized.startsWith("public/")) {
    normalized = normalized.slice("public".length);
  }
  if (!normalized.startsWith("/")) normalized = `/${normalized}`;
  return buildPublicAssetUrl(normalized);
}

/**
 * Licence / medical rows, shared by the operator form and the owner-operator setup.
 * 27 Nov 2026: the licence row asks Ordinary (no date) / Commercial (retest date) —
 * onCategory(id, "ordinary" | "commercial"); the date shows only for Commercial.
 */
export default function LogisticsOperatorDocRows({ items, docs, onPick, onExpiry, onReplace, onCategory, categoryOnFile = false }) {
  return (
    <ul className="log-doc-list">
      {items.map((d) => {
        const entry = docs[d.id];
        const fileLabel =
          entry?.name || entry?.file?.name || (entry?.url ? "On file" : null);
        const existingHref = entry?.url ? publicUrl(entry.url) : null;
        // Item 9: the expiry is compulsory only once a file is attached
        const attached = Boolean(entry?.file || entry?.url);
        const isLicence = d.id === "licence";
        const category = isLicence ? licenceCategoryOf(entry?.licence_category, entry?.expires) : null;
        const ordinary = isLicence && category === "ordinary";
        const needsExpiry = operatorDocNeedsExpiry(d.id, entry);
        const chip = ordinary ? { label: "Ordinary · no expiry", tone: "muted" } : docExpiryChip(entry?.expires);
        // The type is chosen with a new file (or, where the page can save it alone, on the copy on file)
        const canPickCategory = Boolean(onCategory) && (Boolean(entry?.file) || !entry?.url || categoryOnFile);
        return (
          <li key={d.id} className="log-doc-row" data-field={`doc-${d.id}`} data-doc-anchor={d.id}>
            <span className="log-doc-row__icon" aria-hidden="true">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="M7 3h7l5 5v13H7V3Z" />
                <path d="M14 3v5h5" />
              </svg>
            </span>
            <span className="log-doc-row__body">
              <b>{d.label}</b>
              {d.id === "licence" || d.id === "medical" ? (
                <small className="log-doc-row__rule">{docRuleHint(d.id, { operator: true })}</small>
              ) : null}
              <p>
                {fileLabel
                  ? `${fileLabel}${
                      entry?.expires ? ` · expires ${fmtExpiry(entry.expires)}` : ""
                    }`
                  : d.hint}
                {existingHref && !entry?.file ? (
                  <>
                    {" · "}
                    <LogisticsDocLink url={existingHref} name={entry?.name} title={d.label}>
                      View
                    </LogisticsDocLink>
                  </>
                ) : null}
              </p>
              <DocWarning doc={entry} />
              <DocRenewalNote doc={entry} urlOf={publicUrl} label={d.label} />
            </span>
            {entry?.url || entry?.file ? (
              <span className={`log-chip log-chip--${chip.tone}`} data-testid={isLicence ? "licence-expiry-chip" : undefined}>
                {chip.label}
              </span>
            ) : null}
            {entry?.url && !entry?.file && docReviewChip(entry.review) ? (
              <span
                className={`log-chip log-chip--${docReviewChip(entry.review).tone} log-doc-review`}
                data-review={entry.review?.status}
              >
                {docReviewChip(entry.review).label}
              </span>
            ) : null}
            {isLicence && canPickCategory ? (
              <LogisticsLicenceCategory
                value={category}
                onChange={(c) => {
                  onCategory(d.id, c);
                  if (c === "ordinary" && entry?.expires) onExpiry?.(d.id, "");
                }}
              />
            ) : null}
            {ordinary ? null : (
              <label className="log-doc-row__expiry" data-testid={isLicence ? "licence-expiry" : undefined}>
                <span>
                  {expiryLabelFor(d.id)}
                  {needsExpiry && attached ? <span className="log-req"> *</span> : null}
                </span>
                <LogisticsDateInput
                  pickerOnly
                  expiry
                  // v2.7.82: locked while a renewal of this copy waits for the check
                  disabled={Boolean(entry?.replacement && entry.replacement.status !== "rejected" && !entry?.file)}
                  value={entry?.expires || ""}
                  onChange={(e) => onExpiry?.(d.id, e.target.value)}
                  required={needsExpiry && attached}
                  min={tomorrowYmd()}
                />
                {attached && !entry?.expires && needsExpiry ? (
                  <span className="log-field-error">
                    {isLicence ? "Retest / expiry date is required for a commercial licence" : "Expiry date is required"}
                  </span>
                ) : null}
              </label>
            )}
            {onReplace && entry?.url && !entry?.file ? (
              <LogisticsDocReplace
                doc={entry}
                type={d.id}
                label={d.label}
                needsExpiry={isLicence || needsExpiry}
                licenceCategory={category}
                onUpload={(file, expires, cat) => onReplace(d.id, file, expires, cat)}
              />
            ) : null}
            <label
              className="log-doc-row__add"
              title={fileLabel ? "Replace file" : "Upload"}
            >
              <input
                type="file"
                accept={DOC_ACCEPT}
                hidden
                onChange={async (e) => {
                  const [f] = await pickFiles(e);
                  if (f) onPick(d.id, f);
                }}
              />
              {fileLabel ? "↻" : "+"}
            </label>
            <LogisticsCameraButton
              iconOnly
              label={`Take a photo of the ${String(d.label || "document").toLowerCase()}`}
              title={d.label}
              fileName={`${d.id}.jpg`}
              testId={`op-doc-camera-${d.id}`}
              onCapture={(f) => onPick(d.id, f)}
            />
            {/* 2 Dec 2026: e.g. a renewal waiting for Simba's check, shown inside the same box */}
            {entry?.footer ? <div className="log-doc-row__footer">{entry.footer}</div> : null}
          </li>
        );
      })}
    </ul>
  );
}
