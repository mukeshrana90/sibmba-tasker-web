/* Stage 59 — the OLD shipped mobile app against version control (doc 19).
 *
 * Old builds (Android 1.0.1 / iOS 6.23, sibmba-tasker-mobile-app @ feature/logistic_flow) send no
 * X-Version-Control, no X-App-Platform and no ?app_version, and can't be changed. This stage runs
 * the app's OWN request code (thunks, Redux store, logistics http/session — old-app/harness,
 * read-only) with the phone's HTTP client name against :4099, for every admin setting:
 *   a coverage: every API path in the old app, grouped by what the gate does with it
 *   b deploy with defaults (blocking OFF, maintenance OFF): old app works exactly as before
 *   c versions raised (min = latest = 2.0.0) / update available: old app not affected
 *   d BLOCK OLD APPS, Android: sign-in shows the update message and doesn't get in; signed-in
 *     screens don't crash; actions show the message; one push per user; tapping it is safe
 *   e BLOCK OLD APPS, iOS (CFNetwork): same with the App Store link
 *   f never blocked: payments, wallet, subscription webhooks, SOS inbound, logout, files, sockets
 *   g new build next to old: works while old builds are blocked
 *   h maintenance (all platforms): old app gets the maintenance message, new build can sign in
 *   i maintenance for one platform: only that platform's old build is stopped
 *   j everything OFF again: the same signed-in old app recovers, nothing broken is kept
 * The mobile repo must be untouched before and after (git status).
 * Leaves settings at: blocking OFF, maintenance OFF, Android + iOS min = latest = 1.1.0. */
const path = require("path");
const fs = require("fs");
const { execSync } = require("child_process");
const L = require("./lib");
const { run: runOldApp, MOBILE } = require("./old-app/run");
const endpoints = require("./old-app/endpoints");

const UA_ANDROID = "okhttp/4.12.0";
const UA_IOS = "SimbaTasker/2 CFNetwork/1568.100.1 Darwin/24.0.0";
const NEW_ANDROID = { "X-Version-Control": "yes", "X-App-Platform": "android" };
const LOGINS = ["customerLogin", "providerLogin", "corporateLogin", "socialLogin", "logisticsLogin"];
const SIGNED_IN_SCREENS = ["customerHome", "customerBookingsTab", "notificationsScreen", "providerHome", "logisticsShell"];

async function call(method, p, { token, body, headers = {} } = {}) {
  const res = await fetch(`${L.API}/api${p}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: token } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  try {
    return { ...JSON.parse(t), http: res.status };
  } catch {
    return { raw: t.slice(0, 200), http: res.status };
  }
}
const isBlockedBody = (r) => r?.success === false && (r?.code === "APP_BLOCKED" || r?.data?.code === "APP_BLOCKED");
const replyBlocked = (rep) => rep && rep.code === "APP_BLOCKED";
const outboxPushes = () => {
  const f = path.join(__dirname, "outbox.jsonl");
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.channel === "push");
};
const mobileStatus = () => {
  try {
    return execSync("git status --porcelain", { cwd: MOBILE, encoding: "utf8" }).trim();
  } catch (e) {
    return `git status failed: ${e.message}`;
  }
};
const crashes = (out) => Object.entries(out).filter(([k, v]) => k !== "store" && v && v.renderCrash).map(([k, v]) => `${k}: ${v.renderCrash}`);

(async () => {
  const tag = Date.now().toString(36).slice(-5);
  const ADMIN = await L.adminToken();
  const setSettings = (body) => call("PUT", "/admin/app-version", { token: ADMIN, body });
  const OFF = { block_legacy: false, maintenance: { enabled: false, platforms: [], until: null } };
  const VERS = (min, latest) => ({ platforms: { android: { min_version: min, latest_version: latest }, ios: { min_version: min, latest_version: latest } } });

  try {
    const before = mobileStatus();
    L.check(true, `mobile repo state recorded before the run (${before ? "has local changes" : "clean"})`);

    const d = await L.db();
    const { ObjectId } = L.mongoose.Types;
    const mk = async (t, role) => ({ ...(await L.makeCustomer(`${t}-${tag}`, role)), password: "Passw0rd!" });
    const accounts = {
      customer: await mk("oa-cust", 1),
      provider: await mk("oa-prov", 2),
      corporate: await mk("oa-corp", 3),
      owner: await mk("oa-owner", 4),
    };
    // phones that installed the old app registered an FCM token at login
    const deviceToken = (k) => `e2e-old-app-${k}-${tag}`;
    for (const [k, a] of Object.entries(accounts)) {
      await d.collection("users").updateOne({ _id: new ObjectId(a._id) }, { $set: { device_token: deviceToken(k), device_type: "2" }, $unset: { app_block_push_at: "", app_block_push_reason: "" } });
      a.device_token = deviceToken(k); // the old app sends it again on every sign-in
    }
    const oldApp = (ua, only) => runOldApp({ api: L.API, ua, accounts, only });

    /* ───────────────────────────── a ───────────────────────────── */
    L.sec("59a. Every API the old app calls, by gate group");
    const list = endpoints();
    const g = (x) => list.filter((e) => e.group === x).map((e) => e.path);
    L.check(list.length > 150, `old app source read: ${list.length} API paths found`, list.length);
    L.check(["/api/customer/check_payment_status", "/api/customer/initiate_payment", "/api/logistics/job/:id/pay", "/api/service/addSubscription", "/api/service/expiredSubscription"].every((p) => g("always-open").includes(p)), "payments, wallet, subscription and the splash subscription check are always open", g("always-open"));
    L.check(g("always-open").some((p) => /auth\/log-?out$/i.test(p)), "logout is always open (an old app can still sign out)", g("always-open"));
    L.check(["/api/customer/auth/login", "/api/service/auth/login", "/api/logistics/auth/login", "/api/customer/auth/register", "/api/service/auth/socialLogin"].every((p) => g("sign-in").includes(p)), `sign-in / sign-up / recovery: ${g("sign-in").length} paths (open for new builds; old builds stopped while blocking or maintenance is on)`, g("sign-in"));
    L.check(g("checked").includes("/api/customer/getProfile") && g("checked").includes("/api/logistics/session"), `everything else (${g("checked").length} paths) is checked by the gate`, g("checked").length);

    /* ───────────────────────────── b ───────────────────────────── */
    L.sec("59b. Deploy with defaults: old app works as before");
    let r = await setSettings({ ...OFF, ...VERS("1.1.0", "1.1.0") });
    L.check(r.success, "settings as after the deploy seed: blocking OFF, maintenance OFF, 1.1.0 / 1.1.0", r);
    let out = oldApp(UA_ANDROID);
    for (const k of LOGINS.filter((x) => x !== "socialLogin")) L.check(out[k].signedIn && !replyBlocked(out[k].reply), `old Android app: ${k} signs in`, out[k]);
    L.check(out.socialLogin.toasts[0] === "Invalid social token.", "old Android app: Google sign-in reaches its controller (fake token → its own error)", out.socialLogin);
    for (const k of SIGNED_IN_SCREENS) L.check(!out[k].renderCrash && !replyBlocked(out[k].reply), `old Android app: ${k} loads, no crash`, out[k]);
    L.check(out.customerHome.signedIn && out.providerHome.signedIn && out.logisticsShell.shell === "owner tabs", "profiles load and the logistics owner gets the owner tabs", { c: out.customerHome.signedIn, p: out.providerHome.signedIn, shell: out.logisticsShell.shell });
    L.check(out.customerPostTask.signedIn, "old app can still post a task", out.customerPostTask);
    const serviceAddBefore = out.providerHome.storage?.isService_add;
    r = await call("GET", "/customer/getProfile", { token: accounts.customer.token, headers: { "User-Agent": UA_ANDROID } });
    L.check(r.success && r.data?.app_control?.update === "none", "the extra data.app_control on the profile is ignored by the old screens (update: none)", r.data?.app_control);
    const u0 = await d.collection("users").findOne({ _id: new ObjectId(accounts.customer._id) });
    L.check(!u0.app_version, "no installed version is saved for an old app (it never sends one)", u0.app_version);
    L.check(outboxPushes().filter((p) => p.to.startsWith("e2e-old-app-") && p.to.endsWith(tag)).length === 0, "no update push while nothing is blocked");

    /* ───────────────────────────── c ───────────────────────────── */
    L.sec("59c. Raising versions doesn't reach old apps");
    r = await setSettings(VERS("2.0.0", "2.0.0"));
    L.check(r.success, "admin sets Android + iOS min = latest = 2.0.0", r);
    out = oldApp(UA_ANDROID, ["customerLogin", "customerHome", "providerHome", "logisticsShell"]);
    L.check(["customerLogin", "customerHome", "providerHome", "logisticsShell"].every((k) => out[k].signedIn && !out[k].renderCrash), "old Android app still signs in and works (it sends no version, so a minimum can't stop it)", out);
    r = await call("GET", "/customer/getProfile?app_version=1.1.0", { token: accounts.customer.token, headers: NEW_ANDROID });
    L.check(isBlockedBody(r) && r.status_code === 426, "for contrast: a NEW build 1.1.0 is stopped by the 2.0.0 minimum (426)", r);
    r = await setSettings(VERS("2.0.0", "2.1.0"));
    out = oldApp(UA_IOS, ["customerLogin", "customerHome"]);
    L.check(out.customerLogin.signedIn && out.customerHome.signedIn, "update available (latest 2.1.0 > min): old iOS app not affected", out);
    L.check(true, "→ only 'Block apps without version header' (or maintenance) reaches old builds");
    await setSettings(VERS("1.1.0", "1.1.0"));

    /* ───────────────────────────── d ───────────────────────────── */
    L.sec("59d. Block old apps — Android");
    const pushes0 = outboxPushes().length;
    r = await setSettings({ block_legacy: true });
    L.check(r.success, "admin turns 'Block apps without version header' ON", r);
    const settingsNow = await call("GET", "/admin/app-version", { token: ADMIN });
    const updMsg = settingsNow.data?.platforms?.android?.message_required || settingsNow.data?.settings?.platforms?.android?.message_required;
    out = oldApp(UA_ANDROID);
    const msgOf = (o) => o.reply && o.reply.message;
    for (const k of LOGINS) {
      L.check(!out[k].signedIn && out[k].toasts.length === 1 && out[k].toasts[0] === msgOf(out[k]) && replyBlocked(out[k].reply), `${k}: the old app shows "${String(msgOf(out[k])).slice(0, 60)}…" and stays on the login screen`, out[k]);
    }
    L.check(!updMsg || msgOf(out.customerLogin) === updMsg, "the toast is the admin's 'update required' message", { toast: msgOf(out.customerLogin), admin: updMsg });
    L.check(out.customerLogin.reply.status_code === 400 && out.customerLogin.reply.dataType === "array" && /play\.google\.com/.test(out.customerLogin.reply.store_url || ""), "old-build shape: status_code 400, data [] and the Play Store link at the top level", out.customerLogin.reply);
    L.check(crashes(out).length === 0, "no screen crashes (provider Home and the Bookings tab used to: '.filter is not a function')", crashes(out));
    for (const k of SIGNED_IN_SCREENS) L.check(replyBlocked(out[k].reply) && !out[k].signedIn, `signed-in old app, ${k}: blocked, shows no data`, out[k]);
    L.check(out.logisticsShell.shell === "customer Hub tabs", "logistics owner: session can't be read → app falls back to the Hub (whose calls are blocked too)", out.logisticsShell.shell);
    L.check(out.customerPostTask.toasts[0] === msgOf(out.customerPostTask) && replyBlocked(out.customerPostTask.reply) && !out.customerPostTask.signedIn, "an action (Post task) shows the update message and nothing is posted", out.customerPostTask);
    L.check(out.splashReopen.signedIn, "reopening the app still opens from the stored token (the splash only calls the open subscription check)", out.splashReopen);
    const st = JSON.stringify(out.store?.state || {});
    L.check(!/APP_BLOCKED/.test(st) && Object.values(out).every((v) => !v?.storage || !/APP_BLOCKED/.test(JSON.stringify(v.storage))), "no blocked reply is kept in the Redux store or AsyncStorage", st.slice(0, 300));
    // push: the only thing every old build shows on its own
    let pushes = outboxPushes().slice(pushes0).filter((p) => String(p.to).endsWith(tag));
    for (const k of ["customer", "provider", "owner"]) {
      const mine = pushes.filter((p) => p.to === deviceToken(k));
      L.check(mine.length === 1 && mine[0].data?.type === "APP_UPDATE" && mine[0].body === msgOf(out.customerLogin) && /update/i.test(mine[0].title), `signed-in ${k}: exactly one push "${mine[0]?.title}" with the update message`, mine);
    }
    L.check(pushes.every((p) => /play\.google\.com/.test(p.data?.store_url || "")), "the push carries the Play Store link", pushes.map((p) => p.data));
    out = oldApp(UA_ANDROID, ["customerHome", "providerHome", "logisticsShell"]);
    pushes = outboxPushes().slice(pushes0).filter((p) => String(p.to).endsWith(tag));
    L.check(pushes.length === 3, "opening the app again within 6 h doesn't push again", pushes.length);
    out = oldApp(UA_ANDROID, ["pushTap"]);
    L.check(!out.pushTap.renderCrash && !out.pushTap.swallowed && out.pushTap.navigateTo === null, "tapping the push in the old app just opens it (unknown type, no crash, no navigation)", out.pushTap);
    r = await call("GET", "/customer/getProfile", { headers: { "User-Agent": UA_ANDROID } });
    L.check(isBlockedBody(r) && Array.isArray(r.data), "guest (no token) old app: blocked, no push (nobody to send to)", r);

    /* ───────────────────────────── e ───────────────────────────── */
    L.sec("59e. Block old apps — iOS");
    out = oldApp(UA_IOS, ["customerLogin", "providerLogin", "logisticsLogin", "customerHome", "customerBookingsTab", "providerHome"]);
    for (const k of ["customerLogin", "providerLogin", "logisticsLogin"]) L.check(!out[k].signedIn && out[k].toasts[0] === msgOf(out[k]) && /apps\.apple\.com/.test(out[k].reply?.store_url || ""), `old iOS app, ${k}: update message, App Store link, stays on login`, out[k]);
    L.check(crashes(out).length === 0, "old iOS app: no crash on signed-in screens", crashes(out));

    /* ───────────────────────────── f ───────────────────────────── */
    L.sec("59f. Never blocked for old apps (money, safety, sign-out)");
    const H = { "User-Agent": UA_ANDROID };
    const never = [
      ["POST", "/customer/check_payment_status", {}, accounts.customer.token, "payment status after the payment page"],
      ["POST", "/customer/check_payment_status_for_product", {}, accounts.customer.token, "product payment status"],
      ["GET", "/customer/Mywallet", null, accounts.customer.token, "wallet"],
      ["GET", "/service/expiredSubscription", null, accounts.provider.token, "splash subscription check"],
      ["POST", "/service/addSubscription", {}, null, "Google / Apple subscription webhook"],
      ["POST", "/logistics/job/66aa00000000000000000001/pay", {}, accounts.customer.token, "logistics job payment"],
      ["POST", "/logistics/sos/sms-inbound", {}, null, "Twilio SOS inbound"],
      ["GET", "/equipment/health", null, null, "health"],
    ];
    for (const [m, p, body, token, name] of never) {
      r = await call(m, p, { token, body, headers: H });
      L.check(!isBlockedBody(r), `${name} (${p}) still reaches its controller`, r);
    }
    const throwaway = await L.makeCustomer(`oa-logout-${tag}`, 1);
    r = await call("POST", "/customer/auth/logOut", { token: throwaway.token, headers: H });
    L.check(!isBlockedBody(r), "old app can still sign out (customer logOut)", r);
    const fileRes = await fetch(`${L.API}/public/old-app-e2e-missing.png`, { headers: H });
    const fileTxt = await fileRes.text();
    L.check(!/APP_BLOCKED/.test(fileTxt), "image / document files under /public are not gated", fileRes.status);
    // sockets are not part of the gate: record what an old app can still do
    const { io } = require("socket.io-client");
    const sock = io(L.API, { transports: ["websocket"], reconnection: false, extraHeaders: { authorization: accounts.customer.token }, timeout: 5000 });
    const sockState = await new Promise((res) => {
      sock.on("connect", () => res("connected"));
      sock.on("connect_error", (e) => res(`error: ${e.message}`));
      setTimeout(() => res("timeout"), 6000);
    });
    sock.close();
    L.check(sockState === "connected", "recorded: the chat socket still connects for a blocked old app (the gate covers /api only — see doc 19 §6)", sockState);

    /* ───────────────────────────── g ───────────────────────────── */
    L.sec("59g. New build next to old builds while blocking is ON");
    r = await call("POST", "/customer/auth/login", { body: { email: accounts.customer.email, password: "Passw0rd!", role: "1", device_type: "2", device_token: "abc" }, headers: NEW_ANDROID });
    L.check(r.success && r.data?.token, "new build signs in", r);
    r = await call("GET", "/customer/getProfile?app_version=1.1.0", { token: accounts.customer.token, headers: NEW_ANDROID });
    L.check(r.success && r.data?.app_control?.update === "none", "new build profile works (app_control none)", r.data?.app_control || r);
    r = await call("GET", "/logistics/session", { token: accounts.owner.token, headers: { ...NEW_ANDROID } });
    L.check(r.success, "new build logistics session works", r);
    r = await call("GET", "/customer/getProfile", { token: accounts.customer.token, headers: { "X-Version-Control": "yes", "X-App-Platform": "web" } });
    L.check(r.success, "web (sends the flag) works", r);

    /* ───────────────────────────── h ───────────────────────────── */
    L.sec("59h. Maintenance — all platforms");
    const maintMsg = `Old-app E2E maintenance ${tag}: back at 18:00.`;
    const until = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    r = await setSettings({ block_legacy: false, maintenance: { enabled: true, platforms: [], title: "Under maintenance", message: maintMsg, until } });
    L.check(r.success, "blocking OFF, maintenance ON for every platform", r);
    const pushes1 = outboxPushes().length;
    out = oldApp(UA_ANDROID, [...LOGINS, ...SIGNED_IN_SCREENS, "customerPostTask"]);
    for (const k of ["customerLogin", "providerLogin", "corporateLogin", "logisticsLogin"]) L.check(!out[k].signedIn && out[k].toasts[0] === maintMsg && out[k].reply?.reason === "MAINTENANCE", `old app ${k}: shows the maintenance message, stays on login`, out[k]);
    L.check(crashes(out).length === 0, "no crash on signed-in screens during maintenance", crashes(out));
    L.check(out.customerPostTask.toasts[0] === maintMsg, "an action shows the maintenance message", out.customerPostTask);
    pushes = outboxPushes().slice(pushes1).filter((p) => String(p.to).endsWith(tag));
    L.check(pushes.filter((p) => p.to === deviceToken("customer")).length === 1 && pushes.every((p) => p.body === maintMsg && p.title === "Under maintenance" && p.data?.reason === "MAINTENANCE"), "signed-in users get one maintenance push (new reason → new push even within 6 h)", pushes);
    r = await call("POST", "/customer/auth/login", { body: { email: accounts.customer.email, password: "Passw0rd!", role: "1", device_type: "2", device_token: "abc" }, headers: NEW_ANDROID });
    L.check(r.success, "new build: login still reaches its controller during maintenance (its overlay comes from the next call)", r);
    r = await call("GET", "/customer/getProfile?app_version=1.1.0", { token: accounts.customer.token, headers: NEW_ANDROID });
    L.check(isBlockedBody(r) && r.status_code === 503 && r.data?.until, "new build gets the doc 17 shape (503 + until) for its overlay", r);

    /* ───────────────────────────── i ───────────────────────────── */
    L.sec("59i. Maintenance for one platform");
    r = await setSettings({ maintenance: { enabled: true, platforms: ["android"], message: maintMsg } });
    out = oldApp(UA_IOS, ["customerLogin", "customerHome"]);
    L.check(out.customerLogin.signedIn && out.customerHome.signedIn, "Android-only maintenance: old iOS app works", out);
    out = oldApp(UA_ANDROID, ["customerLogin"]);
    L.check(!out.customerLogin.signedIn && out.customerLogin.toasts[0] === maintMsg, "Android-only maintenance: old Android app stopped with the message", out.customerLogin);
    r = await setSettings({ maintenance: { enabled: true, platforms: ["ios"], message: maintMsg } });
    out = oldApp(UA_ANDROID, ["customerLogin", "providerHome"]);
    L.check(out.customerLogin.signedIn && out.providerHome.signedIn, "iOS-only maintenance: old Android app works", out);
    out = oldApp(UA_IOS, ["customerLogin"]);
    L.check(!out.customerLogin.signedIn && out.customerLogin.toasts[0] === maintMsg, "iOS-only maintenance: old iOS app stopped with the message", out.customerLogin);

    /* ───────────────────────────── j ───────────────────────────── */
    L.sec("59j. Everything OFF again — old apps recover");
    r = await setSettings({ ...OFF });
    L.check(r.success, "admin turns maintenance and blocking OFF", r);
    out = oldApp(UA_ANDROID);
    for (const k of [...LOGINS.filter((x) => x !== "socialLogin"), ...SIGNED_IN_SCREENS]) L.check(!out[k].renderCrash && !replyBlocked(out[k].reply), `old app ${k} works again with the same account / token`, out[k]);
    L.check(out.customerHome.signedIn && out.providerHome.signedIn && out.logisticsShell.shell === "owner tabs", "signed-in users get their data and the owner tabs back — no reinstall, no sign-out needed", { shell: out.logisticsShell.shell });
    const pAfter = await d.collection("users").findOne({ _id: new ObjectId(accounts.provider._id) });
    L.check(out.providerHome.storage?.isService_add === serviceAddBefore, "the provider's stored isService_add (set to \"1\" while blocked) is back to its real value after the next profile read", { now: out.providerHome.storage?.isService_add, before: serviceAddBefore });
    L.check(!!pAfter.app_block_push_at, "the last block push time is kept on the user (6 h window)", pAfter.app_block_push_at);

    const after = mobileStatus();
    L.check(after === before, "mobile app repo unchanged by the run (git status same as before)", { before, after });
  } catch (e) {
    L.check(false, "stage crashed", e.stack || String(e));
  } finally {
    await setSettings({
      ...OFF,
      ...VERS("1.1.0", "1.1.0"),
    }).catch(() => {});
    await L.done();
  }
})();
