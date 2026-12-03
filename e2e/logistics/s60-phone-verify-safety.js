/* Stage 60 — phone verify safety + verified-phone rule (3 Dec 2026, backend feature-corporate21July25).
 * The installed app's phone screen (after Google / Apple sign-in) calls
 *   POST /service/auth/verifyPhoneNumber { user_id, phone_number, country_code }  (no token)
 *   POST /customer/auth/verifyOtp { user_id, otp, type: 3 }                       (reply has a token)
 * 1  Takeover blocked: someone else's user_id + an attacker number is refused, nothing sent.
 * 2  The old app's flow still works inside the window its own social sign-in opens; the number
 *    is saved only after the right code (WhatsApp type 3 or SMS type 0).
 * 3  Window expired → refused. Own token → allowed. Number used by another account → refused.
 * 4  5 wrong codes → codes cleared, "Too many wrong codes"; a new code works again.
 * 5  Forged native Apple token → refused.
 * 6  A saved but unverified number keeps phone_required on (phone_unverified); send-code to the
 *    same number sends a code; after verify the flags clear; a verified number is "already yours".
 * 7  Website popup: "Verify your phone number" with the saved number filled in.
 * 8  Admin "Phone missing" filter lists the unverified provider.
 * Run with E2E_WEB=https://localhost:3000 and the test API on :4099. */
const L = require("./lib");
const F = require("./fleet-helpers");

const { OID } = F;

function codeFor(since, tail, channel = "whatsapp") {
  const hit = F.outbox(since).filter((m) => m.channel === channel && String(m.to).endsWith(String(tail)));
  if (!hit.length) return "";
  const m = hit[hit.length - 1];
  return String(m.variables?.["1"] || (String(m.body || m.text || "").match(/\b(\d{4})\b/) || [])[1] || "");
}
async function waitCode(since, tail, channel = "whatsapp", timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const c = codeFor(since, tail, channel);
    if (c) return c;
    await new Promise((r) => setTimeout(r, 300));
  }
  return "";
}
const sent = (since, tail) => F.outbox(since).filter((m) => String(m.to).endsWith(String(tail))).length;
const ts = () => new Date().toISOString();

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "") + Date.now().toString(36).slice(-4);
  const d = await L.db();
  const users = d.collection("users");
  const user = (id) => users.findOne({ _id: OID(id) });
  const base = 779000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const emails = ["victim", "fresh", "late", "brute", "unver", "taken"].reduce((o, k) => ({ ...o, [k]: `s60.${k}.${tag}@${C.DOMAIN}` }), {});
  const actors = [];

  const ins = async (key, extra = {}) => {
    const _id = new L.mongoose.Types.ObjectId();
    const now = new Date();
    await users.insertOne({
      _id, email: emails[key], full_name: `S60 ${key}`, role: 2, owner_id: null, email_verified: 1, account_verified: 1,
      is_completeProfile: 0, is_deleted: 0, is_social: 1, social_platform: 1, social_id: `s60-${tag}-${key}`,
      phone_verified: 0, createdAt: now, updatedAt: now, status: 1, ...extra,
    });
    return { _id: String(_id), token: L.tokenFor(_id) };
  };
  const openWindow = (id, min = 30) => users.updateOne({ _id: OID(id) }, { $set: { phone_setup_until: new Date(Date.now() + min * 60000) } });

  try {
    await F.resetPeople(Object.values(emails));

    L.sec("60.1 Takeover blocked: victim's user_id + attacker number, no token");
    const victim = await ins("victim", { phone_number: num(1), country_code: "+263", phone_verified: 1, is_completeProfile: 1 });
    const attacker = num(99);
    let t0 = ts();
    let r = await L.api("POST", "/service/auth/verifyPhoneNumber", { body: { user_id: victim._id, phone_number: attacker, country_code: "+263" } });
    L.check(r?.status_code === 400 && /already verified/i.test(r?.message || ""), "verified account refused (400)", r?.message);
    r = await L.api("POST", "/corporate/auth/verifyPhoneNumber", { body: { user_id: victim._id, phone_number: attacker, country_code: "+263" } });
    L.check(r?.status_code === 400, "corporate copy refused too", r?.message);
    await new Promise((x) => setTimeout(x, 800));
    L.check(sent(t0, attacker) === 0, "no code sent to the attacker number");
    let v = await user(victim._id);
    L.check(v.phone_number === num(1) && v.phone_verified === 1, "victim's phone unchanged", v.phone_number);
    // an unverified account with no window (attacker never had its sign-in) is refused as well
    const late = await ins("late");
    r = await L.api("POST", "/service/auth/verifyPhoneNumber", { body: { user_id: late._id, phone_number: attacker, country_code: "+263" } });
    L.check(r?.status_code === 400 && /sign in again/i.test(r?.message || ""), "no sign-in window → 'Please sign in again…'", r?.message);
    r = await L.api("POST", "/customer/auth/verifyOtp", { body: { user_id: victim._id, otp: "1234", type: 3 } });
    L.check(r?.status_code === 400 && !r?.data?.token, "verifyOtp with a guessed code gives no token", r?.message);

    L.sec("60.2 Old app flow still works inside its own sign-in window (WhatsApp)");
    const fresh = await ins("fresh");
    await openWindow(fresh._id);
    const freshNum = num(2);
    t0 = ts();
    r = await L.api("POST", "/service/auth/verifyPhoneNumber", { body: { user_id: fresh._id, phone_number: freshNum, country_code: "+263" } });
    L.check(r?.status_code === 200 && /WhatsApp OTP sent successfully/.test(r?.message || ""), "200 + same message as before", r?.message);
    let u = await user(fresh._id);
    L.check(!u.phone_number && u.phone_pending?.phone_number === freshNum, "number waits (not saved before the code)", { saved: u.phone_number, pending: u.phone_pending });
    const code = await waitCode(t0, freshNum);
    L.check(/^\d{4}$/.test(code), "WhatsApp code delivered", code);
    r = await L.api("POST", "/customer/auth/verifyOtp", { body: { user_id: fresh._id, otp: code, type: 3 } });
    L.check(r?.status_code === 200 && r?.data?.token && r?.data?.phone_verified === 1, "verifyOtp type 3 → token + phone_verified 1");
    L.check(!("phone_pending" in (r?.data || {})) && !("otp_attempts" in (r?.data || {})), "reply has no server-only fields");
    u = await user(fresh._id);
    L.check(u.phone_number === freshNum && u.country_code === "+263" && u.phone_verified === 1 && !u.phone_pending && !u.phone_setup_until, "DB: number saved + verified, window closed");
    const prof = await L.api("GET", "/customer/getProfile", { token: fresh.token });
    L.check(prof?.data?.phone_required === false, "profile: phone_required false now");

    L.sec("60.3 SMS path, window expired, own token, number taken");
    const late2 = await ins("taken");
    await openWindow(late2._id);
    r = await L.api("POST", "/service/auth/verifyPhoneNumber", { body: { user_id: late2._id, phone_number: freshNum, country_code: "+263" } });
    L.check(r?.status_code === 400 && /already used by another account/i.test(r?.message || ""), "number of another account refused", r?.message);
    const smsNum = num(3);
    t0 = ts();
    r = await L.api("POST", "/service/auth/verifyPhoneNumber", { body: { user_id: late2._id, phone_number: smsNum, country_code: "+263", type: "sms" } });
    L.check(r?.status_code === 200 && /SMS OTP sent/.test(r?.message || ""), "SMS: 200", r?.message);
    const smsCode = await waitCode(t0, smsNum, "sms");
    L.check(/^\d{4}$/.test(smsCode), "SMS code delivered", smsCode);
    r = await L.api("POST", "/customer/auth/verifyOtp", { body: { user_id: late2._id, otp: smsCode, type: 0 } });
    L.check(r?.status_code === 200 && r?.data?.phone_verified === 1, "SMS code (type 0) verifies the phone too");
    await users.updateOne({ _id: OID(late._id) }, { $set: { phone_setup_until: new Date(Date.now() - 60000) } });
    r = await L.api("POST", "/service/auth/verifyPhoneNumber", { body: { user_id: late._id, phone_number: num(4), country_code: "+263" } });
    L.check(r?.status_code === 400 && /sign in again/i.test(r?.message || ""), "window expired → refused");
    r = await L.api("POST", "/service/auth/verifyPhoneNumber", { token: late.token, body: { user_id: late._id, phone_number: num(4), country_code: "+263" } });
    L.check(r?.status_code === 200, "own token → allowed (no window needed)", r?.message);

    L.sec("60.4 Five wrong codes lock the code; a new one works");
    const brute = await ins("brute");
    await openWindow(brute._id);
    const bruteNum = num(5);
    t0 = ts();
    await L.api("POST", "/service/auth/verifyPhoneNumber", { body: { user_id: brute._id, phone_number: bruteNum, country_code: "+263" } });
    const real = await waitCode(t0, bruteNum);
    const wrong = String(((Number(real) - 1000 + 1) % 9000) + 1000);
    const msgs = [];
    for (let i = 0; i < 5; i++) msgs.push((await L.api("POST", "/customer/auth/verifyOtp", { body: { user_id: brute._id, otp: wrong, type: 3 } }))?.message);
    L.check(msgs.slice(0, 4).every((m) => m === "Invalid OTP") && /Too many wrong codes/.test(msgs[4]), "4× 'Invalid OTP', 5th → 'Too many wrong codes'", msgs);
    r = await L.api("POST", "/customer/auth/verifyOtp", { body: { user_id: brute._id, otp: real, type: 3 } });
    L.check(r?.status_code === 400 && !r?.data?.token, "the real code no longer works after the lock", r?.message);
    const par = await Promise.all(Array.from({ length: 12 }, () => L.api("POST", "/customer/auth/verifyOtp", { body: { user_id: brute._id, otp: real, type: 3 } })));
    L.check(par.every((x) => x?.status_code === 400), "12 parallel tries: none get through");
    t0 = ts();
    await L.api("POST", "/service/auth/verifyPhoneNumber", { body: { user_id: brute._id, phone_number: bruteNum, country_code: "+263" } });
    const again = await waitCode(t0, bruteNum);
    r = await L.api("POST", "/customer/auth/verifyOtp", { body: { user_id: brute._id, otp: again, type: 3 } });
    L.check(r?.status_code === 200 && r?.data?.token, "new code → verified", r?.message);

    L.sec("60.5 Forged native Apple token is refused");
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const forged = `${b64({ alg: "RS256", kid: "fake" })}.${b64({ iss: "https://appleid.apple.com", sub: "victim.apple.sub", email: emails.victim, exp: Math.floor(Date.now() / 1000) + 600 })}.c2ln`;
    for (const p of ["/service/auth/socialLogin", "/customer/auth/socialLogin", "/logistics/auth/socialLogin"]) {
      r = await L.api("POST", p, { body: { type: 2, social_token: forged, role: 2, device_type: "ios" } });
      L.check(r?.success === false && !r?.data?.token, `${p}: refused`, r?.message);
    }

    L.sec("60.6 Saved but unverified number: required until confirmed by code");
    const unver = await ins("unver", { phone_number: num(6), country_code: "+263", phone_verified: 0, is_completeProfile: 1, createdAt: new Date(Date.now() - 40 * 864e5) });
    let p = await L.api("GET", "/customer/getProfile", { token: unver.token });
    L.check(p?.data?.phone_required === true && p?.data?.phone_unverified === true && p?.data?.phone_strict === false, "phone_required + phone_unverified (older account → not strict)", { r: p?.data?.phone_required, u: p?.data?.phone_unverified, s: p?.data?.phone_strict });
    p = await L.api("GET", "/service/getProfile", { token: unver.token });
    L.check(p?.data?.phone_required === true && p?.data?.phone_unverified === true, "/service/getProfile carries the same flags");

    L.sec("60.8 Admin 'Phone missing' filter lists the unverified provider");
    const at = await L.adminToken();
    const listOf = async (name) => JSON.stringify((await L.api("GET", `/admin/getServiceUsers?phone=missing&limit=100&search=${encodeURIComponent(name)}`, { token: at }))?.data || {});
    L.check((await listOf("S60 unver")).includes(emails.unver), "unverified provider is in the 'Phone missing' list");
    L.check(!(await listOf("S60 fresh")).includes(emails.fresh), "verified provider isn't");

    L.sec("60.7 Website popup: 'Verify your phone number' with the number filled in");
    const a = await L.actor("s60-unverified");
    a.keepPhoneGate = true;
    actors.push(a);
    await L.seedAuth(a, { token: unver.token, user: { _id: unver._id, role: 2, owner_id: null } });
    await L.goto(a, "/");
    const modal = a.page.locator('[data-testid="phone-required-modal"]');
    L.check(await modal.waitFor({ timeout: 15000 }).then(() => true).catch(() => false), "popup shows");
    L.check(/Verify your phone number/.test(await a.page.locator('[data-testid="phone-required-title"]').innerText().catch(() => "")), "title: 'Verify your phone number'");
    const shown = (await a.page.locator("#profileNewPhone").inputValue().catch(() => "")).replace(/\D/g, "");
    L.check(shown.endsWith(num(6)), "saved number filled in", shown);
    await L.shot(a, "s60-verify-phone-popup");
    t0 = ts();
    await a.page.locator(".profile-phone__send").click();
    await a.page.waitForSelector("#profilePhoneOtp", { timeout: 15000 });
    const webCode = await waitCode(t0, num(6));
    L.check(/^\d{4}$/.test(webCode), "send-code to the SAME number sends a code", webCode);
    await a.page.locator("#profilePhoneOtp").fill(webCode);
    await a.page.locator(".profile-phone__verify").click();
    L.check(await modal.waitFor({ state: "detached", timeout: 15000 }).then(() => true).catch(() => false), "popup closes after verify");
    u = await user(unver._id);
    L.check(u.phone_verified === 1 && u.phone_number === num(6), "DB: same number, now verified");
    p = await L.api("GET", "/customer/getProfile", { token: unver.token });
    L.check(p?.data?.phone_required === false && p?.data?.phone_unverified === false, "flags clear");
    r = await L.api("POST", "/customer/phone/send-code", { token: unver.token, body: { country_code: "+263", phone_number: num(6), channel: "whatsapp" } });
    L.check(r?.status_code === 400 && /already your phone number/i.test(r?.message || ""), "verified number → 'This is already your phone number'", r?.message);
  } catch (e) {
    L.check(false, "stage crashed", e.stack || e.message);
  } finally {
    for (const a of actors) await a.ctx?.close?.().catch(() => {});
    await F.resetPeople(Object.values(emails)).catch(() => {});
    await L.done();
  }
})();
