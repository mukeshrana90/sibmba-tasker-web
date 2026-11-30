import { LICENCE_CATEGORIES } from "../utils/docExpiry";

/**
 * Ordinary / Commercial choice for a driving / plant licence (27 Nov 2026).
 * Ordinary = open-ended (no date asked); Commercial = retest / expiry date required.
 */
export default function LogisticsLicenceCategory({ value = "ordinary", onChange, disabled = false, name = "licence" }) {
  return (
    <div className="log-licence-cat" role="radiogroup" aria-label="Licence type" data-testid="licence-category">
      <span className="log-licence-cat__label">Licence type</span>
      <div className="log-licence-cat__opts">
        {LICENCE_CATEGORIES.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={value === c.value}
            className={`log-licence-cat__opt${value === c.value ? " is-active" : ""}`}
            data-value={c.value}
            data-name={name}
            disabled={disabled}
            onClick={() => onChange?.(c.value)}
          >
            <b>{c.label}</b>
            <small>{c.hint}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
