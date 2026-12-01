import { Link } from "react-router-dom";
import "../Pages/logistics/logistics.css";

/**
 * Client point 4 (30 Nov 2026): after a unit is added, say it worked and what
 * happens next — papers checked by Simba Tasker, someone to run it, then it is
 * shown to customers. Status comes from the unit's `customer_view` (list API).
 * `saved` = { id, name, kind, operatedBy: "self" | "invite" | "existing" | "later", operatorName }
 */
function docState(unit) {
  if (unit?.customer_view?.bookable) return { tone: "done", text: "Papers verified" };
  const comp = unit?.document_compliance;
  if (!comp) return { tone: "wait", text: "Waiting for Simba Tasker's document check" };
  const block = comp.block;
  if (!block) return { tone: "done", text: "Papers verified" };
  if (block.code === "DOC_PENDING_CHECK") return { tone: "wait", text: "Waiting for Simba Tasker's document check" };
  return { tone: "todo", text: `${block.message || "A document needs attention"} Open the unit to fix it.` };
}

function runState(saved, unit) {
  const cv = unit?.customer_view;
  if (cv?.bookable) return { tone: "done", text: "Someone is live on it" };
  if (saved.operatedBy === "self") return { tone: "todo", text: "You run it yourself — go live from Availability once the papers are verified" };
  if (saved.operatedBy === "invite") {
    return { tone: "wait", text: `Invite sent${saved.operatorName ? ` to ${saved.operatorName}` : ""} — they accept it and Simba Tasker checks their face photo and licence` };
  }
  if (saved.operatedBy === "existing") return { tone: "wait", text: `${saved.operatorName || "Your operator"} goes live on it once the papers are verified` };
  if (unit?.kind === "cab" || saved.kind === "cab") return { tone: "todo", text: "Assign an operator to this cab" };
  return { tone: "todo", text: "Choose who runs it: invite an operator or run it yourself" };
}

const MARK = { done: "✓", wait: "…", todo: "!" };

export default function LogisticsUnitSavedPanel({ saved, unit, onClose }) {
  if (!saved) return null;
  const docs = docState(unit);
  const run = runState(saved, unit);
  const visible = Boolean(unit?.customer_view?.bookable);
  const steps = [
    { key: "saved", tone: "done", title: "Saved", text: `${saved.name || "Your unit"} is in your fleet` },
    { key: "docs", ...docs, title: "Papers" },
    { key: "run", ...run, title: "Who runs it" },
    {
      key: "live",
      tone: visible ? "done" : "wait",
      title: "Customers",
      text: visible ? "Customers can now find and book it" : "Customers see it once the papers are verified and someone is live on it",
    },
  ];
  return (
    <section className="log-unit-saved" role="status" data-testid="unit-saved-panel">
      <div className="log-unit-saved__head">
        <h3>
          <span aria-hidden="true">✓</span> {saved.name || "Unit"} saved — what happens next
        </h3>
        <button type="button" className="log-unit-saved__close" onClick={onClose} aria-label="Hide">
          ×
        </button>
      </div>
      <ol className="log-unit-saved__steps">
        {steps.map((s) => (
          <li key={s.key} className={`is-${s.tone}`} data-step={s.key}>
            <span className="log-unit-saved__mark" aria-hidden="true">
              {MARK[s.tone]}
            </span>
            <span>
              <b>{s.title}</b>
              <small>{s.text}</small>
            </span>
          </li>
        ))}
      </ol>
      <div className="log-unit-saved__actions">
        {saved.id ? (
          <Link className="logistics-cta logistics-cta--primary" to={`/logistics/owner/fleet/${saved.id}`}>
            Open unit
          </Link>
        ) : null}
        {run.tone === "todo" && saved.operatedBy !== "self" ? (
          <Link className="logistics-cta logistics-cta--ghost" to="/logistics/owner/operators/add">
            Invite operator
          </Link>
        ) : null}
        {saved.operatedBy === "self" ? (
          <Link className="logistics-cta logistics-cta--ghost" to="/logistics/owner/availability">
            Availability
          </Link>
        ) : null}
      </div>
    </section>
  );
}
