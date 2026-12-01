import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useDispatch } from "react-redux";
import { toast } from "react-toastify";
import LogisticsActions from "../Redux/Actions/LogisticsActions";
import { refreshLogisticsAccount, useLogisticsAccount } from "./LogisticsAccountBanner";
import "../Pages/logistics/logistics.css";

/**
 * Client point 4 (30 Nov 2026): one place that tells a new owner which step they
 * are on and what to do next, from sign-up until customers can book a unit.
 * Built only from data the web already loads: GET /logistics/me (approval,
 * missing business documents) and GET /logistics/assets (`customer_view`).
 */
const key = (name) => `logistics${name}:${localStorage.getItem("userId") || "me"}`;
const read = (name) => {
  try {
    return localStorage.getItem(key(name));
  } catch {
    return null;
  }
};
const write = (name, value) => {
  try {
    localStorage.setItem(key(name), value);
  } catch {
    /* ignore */
  }
};

// Papers state from the list's document_compliance.block (customer_view names only the first
// reason, e.g. "No operator assigned" while the papers still wait for the check)
const paperBlock = (u) => u?.document_compliance?.block || null;
const unitDocsOk = (u) => Boolean(u?.customer_view?.bookable) || (u?.document_compliance && !paperBlock(u));
const unitDocsWaiting = (u) => paperBlock(u)?.code === "DOC_PENDING_CHECK";
const unitDocsProblem = (u) => Boolean(paperBlock(u)) && !unitDocsWaiting(u);

export function gettingStartedSteps(account, units) {
  const approval = account?.approval?.status || "approved";
  const missing = account?.business_docs_missing || [];
  const active = (units || []).filter((u) => Number(u.is_active) !== 0);
  const bookable = active.filter((u) => u.customer_view?.bookable);
  const docsOk = active.filter(unitDocsOk);
  const docProblem = active.find(unitDocsProblem);
  const waitingDocs = active.find(unitDocsWaiting);
  const noOperator = active.find((u) => u.customer_view?.status_detail === "No operator assigned");
  const first = docsOk[0] || active[0];

  return [
    { key: "account", title: "Account created", state: "done", text: "Signed up and verified." },
    {
      key: "documents",
      title: "Business documents",
      state: missing.length ? "todo" : "done",
      text: missing.length
        ? `Still needed: ${missing.map((m) => String(m).replace(/_/g, " ")).join(", ")}.`
        : "Required documents uploaded.",
      action: missing.length ? { to: "/logistics/owner/verification", label: "Upload documents" } : null,
    },
    {
      key: "approval",
      title: "Company approval",
      state: approval === "approved" ? "done" : approval === "rejected" ? "todo" : "wait",
      text:
        approval === "approved"
          ? "Your company is approved by Simba Tasker."
          : approval === "rejected"
            ? `Not approved${account?.approval?.reason ? `: ${account.approval.reason}` : ""}. Fix it and send it back.`
            : missing.length
              ? "Simba Tasker checks your company once the required documents are uploaded."
              : "Simba Tasker is checking your company. You can add units and operators meanwhile.",
      action: approval === "rejected" ? { to: "/logistics/owner/verification", label: "Fix and resend" } : null,
    },
    {
      key: "unit",
      title: "Add your first unit",
      state: active.length ? "done" : "todo",
      text: active.length ? `${active.length} unit${active.length === 1 ? "" : "s"} in your fleet.` : "Add a truck, cab or machine with its photos and road licence.",
      action: active.length ? null : { to: "/logistics/owner/fleet/add", label: "Add equipment" },
    },
    {
      key: "papers",
      title: "Unit papers verified",
      state: docsOk.length ? "done" : !active.length ? "todo" : docProblem ? "todo" : "wait",
      text: docsOk.length
        ? "Simba Tasker verified the papers."
        : !active.length
          ? "Simba Tasker checks the papers of each unit you add."
          : docProblem
            ? `${docProblem.name || "A unit"}: ${paperBlock(docProblem)?.message || "a document needs attention"}`
            : `${(waitingDocs || active[0]).name || "Your unit"} is waiting for Simba Tasker's document check.`,
      action: docProblem ? { to: `/logistics/owner/fleet/${docProblem._id}`, label: "Open unit" } : null,
    },
    {
      key: "live",
      title: "Visible to customers",
      state: bookable.length ? "done" : docsOk.length || noOperator ? "todo" : "wait",
      text: bookable.length
        ? `Customers can now find and book ${bookable[0].name || "your unit"}${bookable.length > 1 ? ` and ${bookable.length - 1} more` : ""}.`
        : noOperator
          ? `${noOperator.name || "Your unit"} needs someone to run it.`
          : docsOk.length
            ? "Go live on a unit (or have your operator go live) so customers can book it."
            : "Once the papers are verified, you or your operator go live on the unit.",
      action: bookable.length
        ? null
        : noOperator
          ? { to: "/logistics/owner/operators/add", label: "Invite operator" }
          : first && docsOk.length
            ? { to: "/logistics/owner/availability", label: "Go live" }
            : null,
    },
  ];
}

const MARK = { done: "✓", wait: "…", todo: "" };

export default function LogisticsGettingStarted() {
  const dispatch = useDispatch();
  const account = useLogisticsAccount();
  const [units, setUnits] = useState(null);
  const [hidden, setHidden] = useState(() => read("SetupHidden") === "1");
  const [welcome] = useState(() => read("SetupSeen") !== "1");

  const loadUnits = useCallback(async () => {
    const res = await dispatch(LogisticsActions.listAssets());
    setUnits(res?.payload?.data?.assets || []);
  }, [dispatch]);

  useEffect(() => {
    loadUnits();
    write("SetupSeen", "1");
    const onEvt = (e) => {
      const t = String(e?.detail?.type || "");
      if (/ACCOUNT|UNIT_READY|UNIT_NOT_READY|DOC_REVIEW/.test(t)) {
        refreshLogisticsAccount();
        loadUnits();
      }
    };
    window.addEventListener("simba:logistics_notification", onEvt);
    return () => window.removeEventListener("simba:logistics_notification", onEvt);
  }, [loadUnits]);

  const steps = useMemo(() => (account && units ? gettingStartedSteps(account, units) : null), [account, units]);
  const isFleetMember = account?.scope === "fleet";

  // Confirmation moments: company approved, a unit visible to customers (once each)
  useEffect(() => {
    if (!account || isFleetMember) return;
    const now = account.approval?.status || "approved";
    const before = read("ApprovalSeen");
    if (before && before !== "approved" && now === "approved") {
      toast.success("Your company is approved by Simba Tasker ✓ — next: add or check your units");
    }
    write("ApprovalSeen", now);
  }, [account, isFleetMember]);

  useEffect(() => {
    if (!units || isFleetMember) return;
    const ids = units.filter((u) => u.customer_view?.bookable).map((u) => String(u._id));
    const prev = read("BookableSeen");
    if (prev !== null) {
      const seen = new Set(prev ? prev.split(",") : []);
      const fresh = units.filter((u) => ids.includes(String(u._id)) && !seen.has(String(u._id)));
      fresh.forEach((u) => toast.success(`${u.name || "Your unit"} is now visible to customers ✓`));
    }
    write("BookableSeen", ids.join(","));
  }, [units, isFleetMember]);

  if (!steps || isFleetMember) return null;
  const done = steps.filter((s) => s.state === "done").length;
  const allDone = done === steps.length;
  if (allDone && hidden) return null;
  const current = steps.find((s) => s.state !== "done");
  const currentIdx = current ? steps.indexOf(current) + 1 : steps.length;
  const pct = Math.round((done / steps.length) * 100);

  return (
    <section className={`log-setup${allDone ? " is-complete" : ""}`} data-testid="getting-started" aria-label="Getting started">
      <div className="log-setup__head">
        <div>
          <h2>
            {allDone
              ? "You're all set ✓"
              : welcome
                ? `Welcome${account?.company_name ? `, ${account.company_name}` : ""} — let's get your first unit in front of customers`
                : "Getting started"}
          </h2>
          <p>
            {allDone
              ? "Customers can now find and book your units. Keep papers in date so they stay visible."
              : `Step ${currentIdx} of ${steps.length}: ${current.title}`}
          </p>
        </div>
        {allDone ? (
          <button
            type="button"
            className="logistics-cta logistics-cta--ghost"
            onClick={() => {
              write("SetupHidden", "1");
              setHidden(true);
            }}
          >
            Hide
          </button>
        ) : null}
      </div>
      <div className="log-setup__bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${done} of ${steps.length} steps done`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      {allDone ? null : (
        <ol className="log-setup__steps">
          {steps.map((s, i) => (
            <li key={s.key} className={`is-${s.state}${s === current ? " is-current" : ""}`} data-step={s.key} data-state={s.state}>
              <span className="log-setup__mark" aria-hidden="true">
                {MARK[s.state] || i + 1}
              </span>
              <span className="log-setup__body">
                <b>{s.title}</b>
                <small>{s.text}</small>
              </span>
              {s.action ? (
                <Link className={`logistics-cta ${s === current ? "logistics-cta--primary" : "logistics-cta--ghost"} log-setup__action`} to={s.action.to}>
                  {s.action.label}
                </Link>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
