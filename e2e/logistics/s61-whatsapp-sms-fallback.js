/* Stage 61 — WhatsApp first, SMS only when WhatsApp fails (3 Dec 2026, backend feature-corporate21July25).
 * Codes: only the picked channel; WhatsApp failing → the same code by SMS (verify still works).
 * Alerts: every logistics WhatsApp alert that fails goes by SMS; WhatsApp switched off → nothing.
 * The mock fails WhatsApp for +26371888… (MOCK_FAIL_WA_TO) and every send to +26371999… (MOCK_FAIL_TO).
 * Alert sends run through the real backend code in a child process with the mocked Twilio (like s15).
 * Run with the test API on :4099. */
const L = require("./lib");
const F = require("./fleet-helpers");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const { OID } = F;
const BACKEND = path.resolve(__dirname, "../../../sibmba-tasker-backend");
const ts = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The test API's env (fake Twilio, template SIDs, mock failures) for child processes. */
function testApiEnv() {
  const env = { ...process.env, MOCK_OUTBOX: path.join(__dirname, "outbox.jsonl") };
  for (const line of fs.readFileSync(path.join(__dirname, "start-test-api.sh"), "utf8").split("\n")) {
    if (!/^export /.test(line)) continue;
    for (const m of line.slice(7).matchAll(/([A-Z0-9_]+)=('[^']*'|"[^"]*"|\S*)/g)) {
      env[m[1]] = m[2].replace(/^['"]|['"]$/g, "").replace(/\$\{E2E_WEB:-([^}]*)\}/, (_, d) => process.env.E2E_WEB || d).replace(/\$HERE/g, __dirname);
    }
  }
  env.MOCK_OUTBOX = path.join(__dirname, "outbox.jsonl");
  return env;
}
const ENV = testApiEnv();

/** Run backend code (with mocked Twilio) in a child: `body` is an async function body using `r(...)`. */
function backend(body) {
  const out = execFileSync(process.execPath, ["-r", path.join(BACKEND, "scripts/e2e/mock-providers.js"), "-e",
    `require("dotenv").config();const m=require("mongoose");m.connect(process.env.DB_URL).then(async()=>{let out;try{out=await (async()=>{${body}})()}catch(e){out={error:e.message}}console.log("RESULT"+JSON.stringify(out));await m.disconnect()})`],
    { cwd: BACKEND, env: ENV, stdio: "pipe" }).toString();
  const line = out.split("\n").find((l) => l.startsWith("RESULT"));
  return line ? JSON.parse(line.slice(6)) : { error: "no result" };
}

const to = (since, tail) => F.outbox(since).filter((m) => String(m.to).replace(/^whatsapp:/, "").endsWith(String(tail)));
const chans = (since, tail) => to(since, tail).map((m) => m.channel).sort().join(",");
const codeIn = (m) => String(m?.variables?.["1"] || (String(m?.body || "").match(/\b(\d{4})\b/) || [])[1] || "");
async function waitFor(since, tail, channel, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const hit = to(since, tail).filter((m) => m.channel === channel);
    if (hit.length) return hit[hit.length - 1];
    await sleep(300);
  }
  return null;
}

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "") + Date.now().toString(36).slice(-4);
  const d = await L.db();
  const users = d.collection("users");
  const seq = (Date.now() % 9000) + 1000;
  const good = (k) => `77${String(seq).padStart(4, "0")}${String(k).padStart(3, "0")}`; // WhatsApp works
  const waBad = (k) => `71888${String(seq).slice(-2)}${String(k).padStart(2, "0")}`; // WhatsApp fails, SMS works
  const mail = (k) => `s61.${k}.${tag}@${C.DOMAIN}`;
  const keys = ["emailup", "waup", "wabadup", "forgot", "resend", "phonechg", "alert", "alertoff", "owner", "owneroff", "fakeholder", "newreal", "newprov", "verholder", "newowner", "unver", "unverforgot", "sosuser"];

  try {
    await F.resetPeople(keys.map(mail));

    L.sec("61.1 Sign-up codes go only by the picked channel");
    let t0 = ts();
    let r = await L.api("POST", "/customer/auth/register", { body: { email: mail("emailup"), full_name: "S61 Email", country_code: "+263", phone_number: good(1), password: "Passw0rd!", type: 1, role: 1 } });
    L.check(r?.status_code === 200, "email sign-up: 200", r?.message);
    await sleep(1200);
    L.check(to(t0, good(1)).length === 0, "email sign-up: no SMS and no WhatsApp to the phone", chans(t0, good(1)));
    t0 = ts();
    r = await L.api("POST", "/customer/auth/register", { body: { email: mail("waup"), full_name: "S61 Wa", country_code: "+263", phone_number: good(2), password: "Passw0rd!", type: 3, role: 1 } });
    L.check(r?.status_code === 200, "WhatsApp sign-up: 200", r?.message);
    await waitFor(t0, good(2), "whatsapp");
    L.check(chans(t0, good(2)) === "whatsapp", "WhatsApp sign-up: WhatsApp only", chans(t0, good(2)));
    t0 = ts();
    r = await L.api("POST", "/service/auth/register", { body: { email: mail("wabadup"), full_name: "S61 WaBad", country_code: "+263", phone_number: waBad(3), password: "Passw0rd!", type: "3", role: 2 } });
    L.check(r?.status_code === 200, "WhatsApp sign-up (type \"3\" as text) to a number not on WhatsApp: 200", r?.message);
    const sms = await waitFor(t0, waBad(3), "sms");
    L.check(Boolean(sms), "→ the code went by SMS", chans(t0, waBad(3)));
    const uid = String(r?.data?._id || (await users.findOne({ email: mail("wabadup") }))?._id || "");
    r = await L.api("POST", "/customer/auth/verifyOtp", { body: { user_id: uid, otp: codeIn(sms), type: 3 } });
    L.check(r?.status_code === 200 && r?.data?.token, "the SMS code verifies as the WhatsApp code (type 3)", r?.message);

    L.sec("61.2 Forgot password / resend: picked channel, WhatsApp failure → SMS");
    await users.insertOne({ _id: new L.mongoose.Types.ObjectId(), email: mail("forgot"), full_name: "S61 Forgot", role: 1, country_code: "+263", phone_number: waBad(4), email_verified: 1, phone_verified: 1, account_verified: 1, status: 1, is_deleted: 0, createdAt: new Date() });
    t0 = ts();
    r = await L.api("POST", "/customer/auth/forgotPass", { body: { email: mail("forgot"), type: 3 } });
    L.check(r?.status_code === 200 && /by SMS/.test(r?.message || ""), "forgot (WhatsApp) to a non-WhatsApp number: 200, message says SMS", r?.message);
    L.check(Boolean(await waitFor(t0, waBad(4), "sms")), "→ SMS sent");
    t0 = ts();
    r = await L.api("POST", "/customer/auth/forgotPass", { body: { email: mail("forgot"), type: 0 } });
    await waitFor(t0, waBad(4), "sms");
    L.check(r?.status_code === 200 && chans(t0, waBad(4)) === "sms", "forgot (SMS): SMS only", chans(t0, waBad(4)));
    const resendUser = await users.insertOne({ _id: new L.mongoose.Types.ObjectId(), email: mail("resend"), full_name: "S61 Resend", role: 2, country_code: "+263", phone_number: good(5), email_verified: 0, phone_verified: 0, status: 1, is_deleted: 0, createdAt: new Date() });
    t0 = ts();
    r = await L.api("POST", "/service/auth/resendOtp", { body: { user_id: String(resendUser.insertedId), type: 3 } });
    await waitFor(t0, good(5), "whatsapp");
    L.check(r?.status_code === 200 && chans(t0, good(5)) === "whatsapp", "resend (WhatsApp, good number): WhatsApp only", chans(t0, good(5)));

    L.sec("61.3 Phone screen: WhatsApp failing → SMS with the same code");
    const pc = await users.insertOne({ _id: new L.mongoose.Types.ObjectId(), email: mail("phonechg"), full_name: "S61 Phone", role: 2, email_verified: 1, account_verified: 1, status: 1, is_deleted: 0, createdAt: new Date() });
    const pcTok = L.tokenFor(pc.insertedId);
    t0 = ts();
    r = await L.api("POST", "/customer/phone/send-code", { token: pcTok, body: { country_code: "+263", phone_number: waBad(6), channel: "whatsapp" } });
    L.check(r?.status_code === 200 && r?.data?.channel === "sms" && r?.data?.fallback === true, "send-code (WhatsApp) → 200, channel sms, fallback", r?.message);
    const pcSms = await waitFor(t0, waBad(6), "sms");
    r = await L.api("POST", "/customer/phone/verify", { token: pcTok, body: { otp: codeIn(pcSms) } });
    L.check(r?.status_code === 200, "verify with the SMS code", r?.message);
    L.check((await users.findOne({ _id: pc.insertedId }))?.phone_verified === 1, "phone verified");

    L.sec("61.4 Alerts: WhatsApp fails → SMS; works → WhatsApp only; switched off → nothing");
    const mk = async (k, phone, extra = {}) => {
      const _id = new L.mongoose.Types.ObjectId();
      await users.insertOne({ _id, email: mail(k), full_name: `S61 ${k}`, role: 4, owner_id: null, country_code: "+263", phone_number: phone, phone_verified: 1, email_verified: 1, account_verified: 1, status: 1, is_deleted: 0, createdAt: new Date(), ...extra });
      return String(_id);
    };
    const alertBad = await mk("alert", waBad(7));
    const alertOff = await mk("alertoff", waBad(8), { logistics_notify: { whatsapp: false } });
    const jobVars = { 1: "S61-JOB (Harare → Mutare)", 2: "Your operator is in transit", 3: `${L.WEB}/logistics/jobs/abc` };
    for (const key of ["new_job", "doc_review", "job_status"]) {
      t0 = ts();
      const vars = key === "new_job" ? { 1: "Harare → Mutare · 6 ton truck", 2: `${L.WEB}/logistics/driver/job/abc` } : key === "doc_review" ? { 1: "ZINARA licence", 2: "rejected", 3: "Reason: blurry. Please upload a valid copy", 4: `${L.WEB}/logistics/owner/documents` } : jobVars;
      const res = backend(`return require("./src/utils/logistics/jobWhatsapp").sendJobWhatsapp(${JSON.stringify(alertBad)}, ${JSON.stringify(key)}, ${JSON.stringify(vars)}, { category: "essential" })`);
      const m = await waitFor(t0, waBad(7), "sms");
      L.check(res?.channel === "sms" && res?.fallback === true && Boolean(m), `${key}: WhatsApp failed → SMS`, res);
      L.check(/Simba Tasker/.test(m?.body || "") && String(m?.body || "").includes(String(Object.values(vars).slice(-1)[0])), `${key}: SMS carries the message and link`, m?.body);
    }
    t0 = ts();
    let res = backend(`return require("./src/utils/logistics/jobWhatsapp").sendJobWhatsapp(${JSON.stringify(alertOff)}, "job_status", ${JSON.stringify(jobVars)}, { category: "essential" })`);
    await sleep(800);
    L.check(res?.ok === false && to(t0, waBad(8)).length === 0, "WhatsApp switched off → no WhatsApp, no SMS", { res, sent: chans(t0, waBad(8)) });
    const alertGood = await mk("owner", good(9));
    t0 = ts();
    res = backend(`return require("./src/utils/logistics/jobWhatsapp").sendJobWhatsapp(${JSON.stringify(alertGood)}, "job_status", ${JSON.stringify(jobVars)}, { category: "essential" })`);
    await waitFor(t0, good(9), "whatsapp");
    L.check(res?.channel === "whatsapp" && chans(t0, good(9)) === "whatsapp", "WhatsApp works → WhatsApp only (no SMS)", chans(t0, good(9)));
    t0 = ts();
    const codeJob = { _id: new L.mongoose.Types.ObjectId().toString(), job_number: "S61CODE", requester_id: alertBad };
    res = backend(`return require("./src/utils/logistics/jobWhatsapp").sendCustomerCode(${JSON.stringify(codeJob)}, "Harare → Mutare", "4826", "the goods are delivered")`);
    const codeSms = await waitFor(t0, waBad(7), "sms");
    L.check(res?.fallback === true && /4826/.test(codeSms?.body || "") && to(t0, waBad(7)).filter((x) => x.channel === "sms").length === 1, "delivery code: WhatsApp failed → one SMS with the code", codeSms?.body);

    L.sec("61.5 Account decision (approval): SMS only when WhatsApp fails, not when switched off");
    const ownerBad = await F.makeOwner({ ...C.slot("owner", "s61", 0), email: mail("owneroff").replace("owneroff", "ownerbad"), phone: waBad(10) }, { approve: false });
    t0 = ts();
    await L.approveOwner(ownerBad._id, "approved");
    L.check(Boolean(await waitFor(t0, waBad(10), "sms")), "approval to a non-WhatsApp number → SMS", chans(t0, waBad(10)));
    const ownerOff = await F.makeOwner({ ...C.slot("owner", "s61", 1), email: mail("owneroff"), phone: waBad(11) }, { approve: false, extra: { logistics_notify: { whatsapp: false } } });
    t0 = ts();
    await L.approveOwner(ownerOff._id, "approved");
    await sleep(1500);
    L.check(to(t0, waBad(11)).filter((m) => m.channel !== "email").length === 0, "approval with WhatsApp switched off → no WhatsApp, no SMS", chans(t0, waBad(11)));
    await F.resetPeople([mail("owneroff").replace("owneroff", "ownerbad")]);

    L.sec("61.6 A number that was never verified doesn't block a new user; verifying it takes it over");
    {
      const X = good(20);
      // old row with a verified email but a typed-in, never verified phone (fake / mistyped)
      const fake = await users.insertOne({ _id: new L.mongoose.Types.ObjectId(), email: mail("fakeholder"), full_name: "S61 Fake", role: 2, country_code: "+263", phone_number: `0${X}`, phone_verified: 0, email_verified: 1, account_verified: 1, status: 1, is_deleted: 0, createdAt: new Date() });
      r = await L.api("POST", "/user/check-available", { body: { email: mail("newowner"), country_code: "+263", phone_number: X, role: 4 } });
      L.check(r?.data?.phone_taken === false, "owner sign-up step 1: unverified number is not 'taken'", r?.data);
      r = await L.api("POST", "/service/auth/register", { body: { email: mail("newprov"), full_name: "S61 NewProv", country_code: "+263", phone_number: X, password: "Passw0rd!", type: 1, role: 2 } });
      L.check(r?.status_code === 200, "provider sign-up with that number: 200 (not 'already registered')", r?.message);
      const np = await users.findOne({ email: mail("newprov") });
      L.check(np && String(np._id) !== String(fake.insertedId), "a new account was made (the old one wasn't overwritten)");
      L.check((await users.findOne({ _id: fake.insertedId }))?.email === mail("fakeholder"), "old account untouched");
      const nr = await users.insertOne({ _id: new L.mongoose.Types.ObjectId(), email: mail("newreal"), full_name: "S61 Real", role: 2, email_verified: 1, account_verified: 1, status: 1, is_deleted: 0, createdAt: new Date() });
      const tok = L.tokenFor(nr.insertedId);
      t0 = ts();
      r = await L.api("POST", "/customer/phone/send-code", { token: tok, body: { country_code: "+263", phone_number: X, channel: "whatsapp" } });
      L.check(r?.status_code === 200, "phone screen: code sent to the number (not 'already used')", r?.message);
      const m = await waitFor(t0, X, "whatsapp");
      r = await L.api("POST", "/customer/phone/verify", { token: tok, body: { otp: codeIn(m) } });
      L.check(r?.status_code === 200 && (await users.findOne({ _id: nr.insertedId }))?.phone_verified === 1, "verified: the number is the new user's", r?.message);
      const after = await users.findOne({ _id: fake.insertedId });
      L.check(!after.phone_number, "the old unverified copy was removed (that account is asked for a number again)", after.phone_number);
      r = await L.api("POST", "/forgotPass".replace(/^/, "/customer/auth"), { body: { country_code: "+263", phone_number: X, type: 0 } });
      L.check(r?.status_code === 200, "forgot password by that number finds the verified owner", r?.message);
      // now it IS taken
      r = await L.api("POST", "/user/check-available", { body: { email: mail("newowner"), country_code: "+263", phone_number: X, role: 4 } });
      L.check(r?.data?.phone_taken === true, "verified number is 'taken' for the next sign-up", r?.data);
      const other = await users.insertOne({ _id: new L.mongoose.Types.ObjectId(), email: mail("verholder"), full_name: "S61 Other", role: 2, email_verified: 1, account_verified: 1, status: 1, is_deleted: 0, createdAt: new Date() });
      r = await L.api("POST", "/customer/phone/send-code", { token: L.tokenFor(other.insertedId), body: { country_code: "+263", phone_number: X, channel: "sms" } });
      L.check(r?.status_code === 400 && /already used/.test(r?.message || ""), "a verified number still blocks another account", r?.message);
      r = await L.api("POST", "/corporate/auth/register", { body: { email: mail("verholder").replace("verholder", "newcorp"), full_name: "S61 Corp", country_code: "+263", phone_number: X, password: "Passw0rd!", type: 1, role: 3 } });
      L.check(r?.status_code === 400, "corporate sign-up with a verified number: refused", r?.message);
      await users.deleteMany({ email: mail("verholder").replace("verholder", "newcorp") });
    }

    L.sec("61.7 Unverified business number: no WhatsApp / SMS alerts (codes still go)");
    {
      const unver = await mk("unver", good(30), { phone_verified: 0, logistics_plan: { id: "paid", expires_at: new Date(Date.now() + 30 * 86400000) } });
      for (const key of ["job_status", "new_job"]) {
        t0 = ts();
        const vars = key === "new_job" ? { 1: "Harare → Mutare · 6 ton truck", 2: `${L.WEB}/logistics/driver/job/abc` } : jobVars;
        const res2 = backend(`return require("./src/utils/logistics/jobWhatsapp").sendJobWhatsapp(${JSON.stringify(unver)}, ${JSON.stringify(key)}, ${JSON.stringify(vars)}, { category: "essential" })`);
        await sleep(600);
        L.check(res2?.ok === false && (res2?.reason || res2?.error) === "phone_unverified" && to(t0, good(30)).length === 0, `${key}: nothing on WhatsApp or SMS`, { res2, sent: chans(t0, good(30)) });
      }
      const ownerU = await F.makeOwner({ ...C.slot("owner", "s61", 2), email: mail("unver").replace("unver", "unverowner"), phone: good(31) }, { approve: false });
      await users.updateOne({ _id: new L.mongoose.Types.ObjectId(ownerU._id) }, { $set: { phone_verified: 0 } });
      t0 = ts();
      await L.approveOwner(ownerU._id, "approved");
      await sleep(1500);
      L.check(to(t0, good(31)).filter((m) => m.channel !== "email").length === 0, "account approval: no WhatsApp / SMS to an unverified number", chans(t0, good(31)));
      await F.resetPeople([mail("unver").replace("unver", "unverowner")]);
      // codes (sign-up / phone screen) still go: the phone screen to the same unverified number
      t0 = ts();
      r = await L.api("POST", "/customer/phone/send-code", { token: L.tokenFor(unver), body: { country_code: "+263", phone_number: good(30), channel: "whatsapp" } });
      L.check(r?.status_code === 200 && Boolean(await waitFor(t0, good(30), "whatsapp")), "the verify code still goes to it", r?.message);
      // forgot password: no code to an unverified number
      await users.insertOne({ _id: new L.mongoose.Types.ObjectId(), email: mail("unverforgot"), full_name: "S61 UF", role: 2, country_code: "+263", phone_number: good(32), phone_verified: 0, email_verified: 1, account_verified: 1, status: 1, is_deleted: 0, createdAt: new Date() });
      r = await L.api("POST", "/service/auth/forgotPass", { body: { email: mail("unverforgot"), lookup: true } });
      L.check(r?.data?.has_phone === false && (r?.data?.channels || []).join() === "email" && !r?.data?.phone_masked, "forgot: only Email offered for an unverified number", r?.data);
      t0 = ts();
      r = await L.api("POST", "/service/auth/forgotPass", { body: { email: mail("unverforgot"), type: 3 } });
      await sleep(600);
      L.check(r?.status_code === 400 && /verified phone/i.test(r?.message || "") && to(t0, good(32)).length === 0, "forgot by WhatsApp: refused, nothing sent", r?.message);
    }

    L.sec("61.8 SOS: contacts get WhatsApp, SMS only if WhatsApp fails; contacts need no verification");
    {
      const sosU = await mk("sosuser", good(40));
      const ownerUnver = await mk("unverforgot".replace("unverforgot", "sosowner"), good(41), { phone_verified: 0 });
      t0 = ts();
      const res3 = backend(`const S=require("./src/utils/logistics/sos");const {User}=require("./src/models");
        const user=await User.findById(${JSON.stringify(sosU)}).lean(); const owner=await User.findById(${JSON.stringify(ownerUnver)}).lean();
        user.emergency_contacts=[{name:"Mum",country_code:"+263",phone_number:${JSON.stringify(good(42))}},{name:"Bro",country_code:"+263",phone_number:${JSON.stringify(waBad(43))}}];
        const log=await S.fanOutSos({_id:"s61sos",location:{lat:-17.8,lng:31.05},createdAt:new Date()},{user,owner,other:null,asset:null});
        return log.map(r=>[r.target,r.channel,r.to,r.ok]);`);
      await sleep(800);
      L.check(chans(t0, good(42)) === "whatsapp", "contact on WhatsApp: WhatsApp only", chans(t0, good(42)));
      L.check(Boolean(await waitFor(t0, waBad(43), "sms")) && to(t0, waBad(43)).filter((m) => m.channel === "sms").length === 1, "contact not on WhatsApp: WhatsApp failed → one SMS", chans(t0, waBad(43)));
      L.check(to(t0, good(41)).filter((m) => m.channel !== "email").length === 0, "fleet owner with an unverified number: no WhatsApp / SMS (push + email only)", { log: res3, sent: chans(t0, good(41)) });
      L.check(Array.isArray(res3) && res3.some((x) => x[0] === "owner" && x[1] === "push"), "owner still gets the push", res3);
      await users.deleteMany({ _id: new L.mongoose.Types.ObjectId(ownerUnver) });
    }
  } catch (e) {
    L.check(false, "stage crashed", e.stack || e.message);
  } finally {
    await F.resetPeople(keys.map(mail)).catch(() => {});
    await d.collection("users").deleteMany({ email: { $regex: `^s61\\..*\\.${tag}@` } }).catch(() => {});
    await L.done();
  }
})();
