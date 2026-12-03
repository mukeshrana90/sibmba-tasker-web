import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import Modal from "react-bootstrap/Modal";
import Api from "../Services/api";
import ProfilePhoneField from "./ProfilePhoneField";
import { refreshLogisticsAccount } from "./LogisticsAccountBanner";
import "./PhoneRequiredGate.css";

/**
 * Compulsory phone for business accounts (client, 1 Dec 2026).
 *
 * Equipment owners, operators (role 4), service providers (2) and corporate (3) must
 * have a phone number; Google / Apple sign-up creates the account without one.
 * GET /customer/getProfile (any role) returns `phone_required` and `phone_strict`:
 * - strict (account made since the rule started): the popup can't be closed — it is
 *   the sign-up's phone step. Only "Sign out" leaves it.
 * - otherwise (older accounts): "Remind me later" hides it for this browser session
 *   and a slim bar stays on top; the popup comes back on the next visit / sign-in.
 * The number is saved by the coded flow (/customer/phone/send-code + /verify).
 * 3 Dec 2026: a saved number counts only once confirmed by code; `phone_unverified`
 * switches the popup to "Verify your phone number" with that number filled in.
 * Customers (role 1) never see it — their phone stays optional.
 */
const ROLES = ["2", "3", "4"];
const LATER_KEY = "simba_phone_later";
const SKIP_PATHS = [
  /^\/login/,
  /^\/sign-up/,
  /^\/otp-varification/,
  /^\/forgot-password/,
  /^\/reset-password/,
  /^\/logistics\/invite/,
  /^\/terms-and-conditions/,
  /^\/privacy-policy/,
  /^\/payment-status/,
];

export const PHONE_CHECK_EVENT = "simba:phone_check";

/** Ask the gate to re-check now (e.g. right after a Google / Apple sign-in). */
export function requestPhoneCheck() {
  window.dispatchEvent(new CustomEvent(PHONE_CHECK_EVENT));
}

const session = () => localStorage.getItem("token") || localStorage.getItem("temptoken") || "";

export default function PhoneRequiredGate() {
  const location = useLocation();
  const [state, setState] = useState(null); // { required, strict, country_code }
  // "Later" is kept for this sign-in only (the session token), so it returns after signing in again
  const [laterFor, setLaterFor] = useState(() => sessionStorage.getItem(LATER_KEY) || "");
  const last = useRef({ token: "", at: 0 });

  const role = localStorage.getItem("role") || "";
  const skipped = SKIP_PATHS.some((re) => re.test(location.pathname));

  const check = useCallback(async (force = false) => {
    const token = session();
    if (!token || !ROLES.includes(localStorage.getItem("role") || "")) {
      setState(null);
      return;
    }
    // one request per minute unless forced or the account changed
    if (!force && last.current.token === token && Date.now() - last.current.at < 60000) return;
    last.current = { token, at: Date.now() };
    try {
      const r = await Api.get("/customer/getProfile");
      const u = r?.data?.data;
      if (!r?.data?.success || !u) return;
      setState({
        required: Boolean(u.phone_required),
        strict: Boolean(u.phone_strict),
        // 3 Dec 2026: a saved number that was never confirmed by code is verified here
        unverified: Boolean(u.phone_unverified),
        country_code: u.country_code || "",
        phone_number: u.phone_unverified ? String(u.phone_number || "") : "",
      });
    } catch {
      /* offline — try again on the next page */
    }
  }, []);

  useEffect(() => {
    if (!skipped) check();
  }, [location.pathname, skipped, check]);

  useEffect(() => {
    const onCheck = () => check(true);
    const onFocus = () => check();
    const onNotif = (e) => {
      if (String(e?.detail?.type || "") === "phone_missing") check(true);
    };
    window.addEventListener(PHONE_CHECK_EVENT, onCheck);
    window.addEventListener("focus", onFocus);
    window.addEventListener("simba:logistics_notification", onNotif);
    return () => {
      window.removeEventListener(PHONE_CHECK_EVENT, onCheck);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("simba:logistics_notification", onNotif);
    };
  }, [check]);

  const later = Boolean(laterFor) && laterFor === session();

  if (skipped || !state?.required || !ROLES.includes(role) || !session()) return null;

  const onAdded = () => {
    setState((s) => ({ ...s, required: false, strict: false }));
    sessionStorage.removeItem(LATER_KEY);
    if (role === "4") refreshLogisticsAccount();
    window.dispatchEvent(new CustomEvent("simba:phone_added"));
  };

  const remindLater = () => {
    sessionStorage.setItem(LATER_KEY, session());
    setLaterFor(session());
  };

  const signOut = () => {
    localStorage.clear();
    sessionStorage.removeItem(LATER_KEY);
    window.location.assign("/login");
  };

  const who =
    role === "4" ? "Customers and Simba Tasker use it for WhatsApp job updates and to reach you about your units."
      : "Customers and Simba Tasker use it for WhatsApp notifications and to reach you about your services.";

  if (later && !state.strict) {
    return (
      <div className="phone-gate-bar" role="status" data-testid="phone-required-bar">
        <span>
          <b>{state.unverified ? "Verify your phone number." : "Add your phone number."}</b> It&apos;s required for business accounts.
        </span>
        <button type="button" onClick={() => setLaterFor("")} data-testid="phone-required-bar-add">
          Add now
        </button>
      </div>
    );
  }

  return (
    <Modal
      show
      centered
      backdrop="static"
      keyboard={false}
      className="phone-gate"
      dialogClassName="phone-gate__dialog"
      data-testid="phone-required-modal"
      data-strict={state.strict ? "1" : "0"}
      onHide={() => {}}
    >
      <Modal.Body>
        <div className="phone-gate__icon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z" />
          </svg>
        </div>
        <h2 className="phone-gate__title" data-testid="phone-required-title">
          {state.unverified ? "Verify your phone number" : "Add your phone number"}
        </h2>
        <p className="phone-gate__text">
          {state.unverified
            ? `Your phone number hasn't been confirmed yet. ${who} Check the number below and we'll send a code to confirm it.`
            : `A phone number is required for business accounts. ${who} We'll send a code to check it.`}
        </p>
        <ProfilePhoneField bare countryCode={state.country_code} phoneNumber="" startNumber={state.phone_number} onChanged={onAdded} />
        <div className="phone-gate__foot">
          {state.strict ? (
            <button type="button" className="btn btn-link phone-gate__signout" onClick={signOut} data-testid="phone-required-signout">
              Sign out
            </button>
          ) : (
            <button type="button" className="btn btn-link phone-gate__later" onClick={remindLater} data-testid="phone-required-later">
              Remind me later
            </button>
          )}
        </div>
      </Modal.Body>
    </Modal>
  );
}
