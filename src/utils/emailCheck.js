import Api from "../Services/api";

/** Same shape the backend accepts (allows "+" tags and long TLDs). */
export const EMAIL_PATTERN =
  /^(?!\.)(?!.*\.\.)[A-Za-z0-9._%+-]{1,64}(?<!\.)@([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;

/**
 * Ask the server whether an email is genuine (deliverable domain, not a
 * typo like gmail.comcom). Resolves { ok, message?, suggestion? }; on a
 * network error it resolves ok so sign-up is never blocked by the check.
 */
export async function checkEmailRemote(email) {
  try {
    const res = await Api.post("/user/check-email", { email }, { skipAuth: true, skipAuthRedirect: true });
    return res?.data?.data || { ok: true };
  } catch {
    return { ok: true };
  }
}

/**
 * Is this email / phone already registered? (27 Nov 2026 — sign-up step 1)
 * Resolves { email_taken, phone_taken } with the same rule the register call
 * for that role uses. Fails open: a network error never blocks sign-up.
 */
export async function checkSignupAvailable({ email, country_code, phone_number, role } = {}) {
  try {
    const res = await Api.post(
      "/user/check-available",
      { email: email || undefined, country_code: country_code || undefined, phone_number: phone_number || undefined, role },
      { skipAuth: true, skipAuthRedirect: true }
    );
    const d = res?.data?.data || {};
    return { email_taken: d.email_taken === true, phone_taken: d.phone_taken === true };
  } catch {
    return { email_taken: false, phone_taken: false };
  }
}

/**
 * Owner's Add-unit form: would an operator invite to this email work? (27 Nov 2026)
 * Checked before the unit is saved, with the same rules as POST /logistics/sub-user
 * (format, deliverable domain, email already used by an account, invite pending).
 * Resolves { ok, message?, code?, suggestion? }; fails open on a network error.
 */
export async function checkInviteEmail({ email, phone_number, country_code } = {}) {
  const value = String(email || "").trim().toLowerCase();
  if (!value) return { ok: false, code: "EMAIL_INVALID", message: "Enter the operator's email, or pick Decide later" };
  if (!EMAIL_PATTERN.test(value)) {
    return { ok: false, code: "EMAIL_INVALID", message: "Enter a valid email address (e.g. name@gmail.com)" };
  }
  try {
    const res = await Api.post("/logistics/sub-user/check-email", {
      email: value,
      phone_number: phone_number || undefined,
      country_code: phone_number ? country_code : undefined,
      send_via: ["email"],
    });
    const d = res?.data?.data;
    return d && d.ok === false ? d : { ok: true };
  } catch {
    return { ok: true };
  }
}
