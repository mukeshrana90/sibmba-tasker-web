/* Stage 53 — app version control + maintenance (doc 17).
 *  a API: X-Version-Control / X-App-Platform headers, ?app_version= on the 4 profile APIs,
 *     APP_BLOCKED (UPDATE_REQUIRED / MAINTENANCE), app_control "available", installed version saved
 *  b Old apps (no flag): pass while blocking is OFF, APP_BLOCKED (old-build shape, doc 19) when ON;
 *     sign-in stops old builds only; payments, Google/Apple/Twilio callbacks, logout, health and
 *     admin are never blocked
 *  c Maintenance per platform; /app/status
 *  d Web: sends both headers; maintenance overlay covers the page, can't be closed (Esc, clicks,
 *     navigation), page behind is inert; Try again clears it once maintenance is off
 *  e Admin Version Control page (:3012 → :4099): cards, save with confirm + history, email modal
 *     (preview, count, test send, send, campaign done, 24 h duplicate block)
 * Leaves settings at: blocking OFF, maintenance OFF, Android + iOS min = latest = 1.1.0. */
const L = require("./lib");

const ADMIN_WEB = process.env.E2E_ADMIN_WEB || "http://localhost:3012";
const NEW_ANDROID = { "X-Version-Control": "yes", "X-App-Platform": "android" };
const NEW_IOS = { "X-Version-Control": "yes", "X-App-Platform": "ios" };
const OLD_ANDROID = { "User-Agent": "okhttp/4.9.2" };

async function call(method, p, { token, body, headers = {} } = {}) {
  const res = await fetch(`${L.API}/api${p}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: token } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  try {
    return JSON.parse(t);
  } catch {
    return { raw: t, http: res.status };
  }
}
const blocked = (r) => r?.success === false && r?.data?.code === "APP_BLOCKED";
// doc 19: old builds (no flag) get the block as status_code 400 + data [] with the details on top
const oldBlocked = (r) => r?.success === false && r?.status_code === 400 && r?.code === "APP_BLOCKED" && Array.isArray(r?.data);
const outbox = () =>
  require("fs")
    .readFileSync(require("path").join(__dirname, "outbox.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

(async () => {
  const tag = Date.now().toString(36).slice(-5);
  const ADMIN = await L.adminToken();
  const admin = (method, p, body) => call(method, `/admin${p}`, { token: ADMIN, body });
  const setSettings = (body) => admin("PUT", "/app-version", body);
  const BASE = {
    block_legacy: false,
    maintenance: { enabled: false, platforms: [], until: null },
    platforms: {
      android: { min_version: "1.1.0", latest_version: "1.2.0" },
      ios: { min_version: "1.1.0", latest_version: "1.1.0" },
    },
  };
  const actors = [];

  try {
    const cust = await L.makeCustomer(`vc-cust-${tag}`, 1);
    const prov = await L.makeCustomer(`vc-prov-${tag}`, 2);
    const corp = await L.makeCustomer(`vc-corp-${tag}`, 3);
    const owner = await L.makeCustomer(`vc-owner-${tag}`, 4);
    const d = await L.db();
    const { ObjectId } = L.mongoose.Types;

    L.sec("53a. New apps: profile APIs check the installed version");
    let r = await setSettings(BASE);
    L.check(r.success, "admin saves Android 1.1.0 / 1.2.0 and iOS 1.1.0 / 1.1.0", r);
    r = await call("GET", "/customer/getProfile?app_version=1.0.0", { token: cust.token, headers: NEW_ANDROID });
    L.check(blocked(r) && r.data.reason === "UPDATE_REQUIRED" && r.status_code === 426, "Android 1.0.0 below minimum → APP_BLOCKED / UPDATE_REQUIRED (426)", r);
    L.check(/play\.google\.com/.test(r.data?.store_url || "") && r.data?.min_version === "1.1.0" && r.data?.current_version === "1.0.0", "the block carries the Play Store link, minimum and current version", r.data);
    L.check(r.data?.title === "Update required" && r.message.length > 10, "title and message come from the backend", r);
    r = await call("GET", "/customer/getProfile?app_version=1.1.0", { token: cust.token, headers: NEW_ANDROID });
    L.check(r.success && r.data?.app_control?.update === "available" && r.data.app_control.latest_version === "1.2.0", "Android 1.1.0 → profile works + app_control.update = available (1.2.0)", r.data?.app_control);
    const u = await d.collection("users").findOne({ _id: new ObjectId(cust._id) });
    L.check(u.app_platform === "android" && u.app_version === "1.1.0" && u.app_seen_at, "installed platform + version saved on the user", { p: u.app_platform, v: u.app_version });
    r = await call("GET", "/service/getProfile?app_version=1.0.5", { token: prov.token, headers: NEW_IOS });
    L.check(blocked(r) && /apps\.apple\.com/.test(r.data?.store_url || ""), "service getProfile: iOS 1.0.5 → blocked with the App Store link", r);
    r = await call("GET", "/corporate/getProfile?app_version=1.1.0", { token: corp.token, headers: NEW_IOS });
    L.check(r.success && r.data?.app_control?.update === "none", "corporate getProfile: iOS 1.1.0 (= latest) → none", r.data?.app_control || r);
    r = await call("GET", "/logistics/me?app_version=1.2.0", { token: owner.token, headers: NEW_ANDROID });
    L.check(r.success && r.data?.app_control?.update === "none" && r.data?.user, "logistics /me: Android 1.2.0 → none, profile unchanged", r.data?.app_control || r);
    r = await call("GET", "/logistics/me", { token: owner.token, headers: { "X-Version-Control": "yes", "X-App-Platform": "web" } });
    L.check(r.success && r.data?.app_control?.update === "none", "web (no app_version) → never an update block", r.data?.app_control || r);

    L.sec("53b. Old apps (no X-Version-Control)");
    r = await call("GET", "/customer/getProfile", { token: cust.token, headers: OLD_ANDROID });
    L.check(r.success, "blocking OFF (rollout default): old app works", r);
    r = await setSettings({ block_legacy: true });
    L.check(r.success && r.data.changes.some((c) => /Block apps without version header: ON/.test(c)), "admin turns blocking ON (history line written)", r.data?.changes);
    r = await call("GET", "/customer/getProfile", { token: cust.token, headers: OLD_ANDROID });
    L.check(oldBlocked(r) && r.reason === "UPDATE_REQUIRED" && r.platform === "android", "old Android app → APP_BLOCKED in the old-build shape (platform guessed from okhttp)", r);
    r = await call("GET", "/customer/getProfile", { token: cust.token, headers: { "User-Agent": "SimbaTasker/4 CFNetwork/1490 Darwin/23.2.0" } });
    L.check(oldBlocked(r) && r.platform === "ios" && /apps\.apple\.com/.test(r.store_url || ""), "old iOS app → APP_BLOCKED with the App Store link", r);
    r = await call("GET", "/customer/getProfile?app_version=1.2.0", { token: cust.token, headers: NEW_ANDROID });
    L.check(r.success, "new app with the flag still works", r);
    // doc 19: sign-in APIs stop OLD builds (they show the message on the login screen) but not new ones
    const signIn = [
      ["POST", "/customer/auth/login", { email: `nobody-${tag}@e2e.example.com`, password: "x" }, "customer login"],
      ["POST", "/logistics/auth/login", { email: `nobody-${tag}@e2e.example.com`, password: "x" }, "logistics login"],
      ["POST", "/user/check-available", { email: `nobody-${tag}@e2e.example.com` }, "sign-up taken check"],
    ];
    for (const [m, p, body, name] of signIn) {
      r = await call(m, p, { body, headers: OLD_ANDROID });
      L.check(oldBlocked(r), `old app, blocking ON: ${name} (${p}) → blocked with the update message`, r);
      r = await call(m, p, { body, headers: NEW_ANDROID });
      L.check(!blocked(r) && !oldBlocked(r), `new app, blocking ON: ${name} still reaches its controller`, r);
    }
    const never = [
      ["POST", "/customer/auth/logOut", null, "logout"],
      ["GET", "/customer/Mywallet", null, "wallet"],
      ["POST", "/customer/check_payment_status", {}, "payment status"],
      ["POST", "/service/addSubscription", {}, "Google / Apple subscription webhook"],
      ["POST", "/logistics/sos/sms-inbound", {}, "Twilio SOS inbound"],
      ["GET", "/equipment/health", null, "health"],
    ];
    for (const [m, p, body, name] of never) {
      const tok = p.includes("logOut") ? (await L.makeCustomer(`vc-bye-${tag}`, 1)).token : p.includes("Mywallet") || p.includes("check_payment") ? cust.token : undefined;
      r = await call(m, p, { token: tok, body, headers: OLD_ANDROID });
      L.check(!blocked(r) && !oldBlocked(r), `old app, blocking ON: ${name} (${p}) is never blocked`, r);
    }
    r = await call("GET", "/admin/app-version", { token: ADMIN });
    L.check(r.success, "admin API is never blocked", r);

    L.sec("53c. Maintenance");
    r = await setSettings({ block_legacy: false, maintenance: { enabled: true, platforms: ["ios"], title: "Under maintenance", message: `E2E maintenance ${tag}` } });
    L.check(r.success, "maintenance ON for iOS only", r);
    r = await call("GET", "/logistics/me?app_version=1.2.0", { token: owner.token, headers: NEW_ANDROID });
    L.check(r.success, "Android not affected", r);
    r = await call("GET", "/customer/getProfile?app_version=1.1.0", { token: cust.token, headers: NEW_IOS });
    L.check(blocked(r) && r.data.reason === "MAINTENANCE" && r.status_code === 503 && r.message === `E2E maintenance ${tag}`, "iOS → APP_BLOCKED / MAINTENANCE (503) with the admin message", r);
    const until = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    r = await setSettings({ maintenance: { enabled: true, platforms: [], until } });
    r = await call("GET", "/app/status", { headers: NEW_ANDROID });
    L.check(blocked(r) && r.data.reason === "MAINTENANCE" && r.data.until, "every platform: /app/status → MAINTENANCE with the 'back by' time", r);
    r = await call("POST", "/customer/auth/login", { body: { email: `nobody-${tag}@e2e.example.com`, password: "x" }, headers: NEW_ANDROID });
    L.check(!blocked(r), "login still reaches its controller during maintenance", r);

    L.sec("53d. Web: headers + maintenance overlay");
    r = await setSettings({ maintenance: { enabled: true, platforms: ["web"], title: "Under maintenance", message: `Web maintenance ${tag}`, until } });
    const w = await L.actor("s53-web");
    actors.push(w);
    const sent = [];
    w.page.on("request", (q) => {
      if (/\/api\//.test(q.url())) sent.push(q.headers());
    });
    await L.seedAuth(w, { token: cust.token, user: { _id: cust._id, role: 1 } });
    await w.page.goto(`${L.WEB}/`, { waitUntil: "domcontentloaded" });
    const overlay = w.page.locator('[data-testid="app-blocked-overlay"]');
    await overlay.waitFor({ timeout: 20000 }).catch(() => {});
    L.check(await overlay.isVisible(), "web page shows the full-screen maintenance overlay");
    L.check(sent.length > 0 && sent.every((h) => h["x-version-control"] === "yes" && h["x-app-platform"] === "web"), "every web API call sends X-Version-Control: yes + X-App-Platform: web", sent.slice(0, 2));
    const txt = await overlay.innerText();
    L.check(/Under maintenance/.test(txt) && txt.includes(`Web maintenance ${tag}`) && /Expected back/.test(txt), "overlay shows the backend title, message and 'Expected back' time", txt);
    L.check((await overlay.getAttribute("data-reason")) === "MAINTENANCE", "reason MAINTENANCE");
    const box = await overlay.boundingBox();
    L.check(box && box.width >= 1400 && box.height >= 880, "overlay covers the whole window", box);
    await w.page.keyboard.press("Escape");
    await w.page.mouse.click(30, 30);
    await w.page.waitForTimeout(500);
    L.check(await overlay.isVisible(), "Esc and clicking outside don't close it");
    L.check(await w.page.evaluate(() => document.getElementById("root")?.hasAttribute("inert") && document.body.style.overflow === "hidden"), "page behind is inert and can't scroll");
    L.check((await w.page.locator('[data-testid="app-blocked-overlay"] button').count()) === 1 && /Try again/.test(await overlay.locator("button").innerText()), "only one button: Try again (no close)");
    await L.shot(w, "s53-web-maintenance");
    await w.page.goto(`${L.WEB}/logistics`, { waitUntil: "domcontentloaded" });
    await overlay.waitFor({ timeout: 20000 }).catch(() => {});
    L.check(await overlay.isVisible(), "another page / reload: still blocked");
    await w.page.locator('[data-testid="app-blocked-overlay"] button').click();
    await w.page.waitForTimeout(1500);
    L.check(await overlay.isVisible(), "Try again while maintenance is still ON → stays");
    r = await setSettings({ maintenance: { enabled: false } });
    await w.page.locator('[data-testid="app-blocked-overlay"] button').click();
    await overlay.waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
    L.check(!(await overlay.isVisible().catch(() => false)), "maintenance OFF → Try again clears the overlay");
    L.check(await w.page.evaluate(() => !document.getElementById("root")?.hasAttribute("inert")), "page is usable again");

    L.sec("53e. Admin Version Control page");
    // users the update email must reach / skip
    const mk = async (k, extra) => {
      const p = await L.makeCustomer(`vc-mail-${k}-${tag}`, 1);
      await d.collection("users").updateOne({ _id: new ObjectId(p._id) }, { $set: extra });
      return p;
    };
    const oldA = await mk("old", { app_platform: "android", app_version: "1.0.0" });
    const curA = await mk("cur", { app_platform: "android", app_version: "1.3.0" });
    const unverified = await mk("unv", { app_platform: "android", app_version: "1.0.0", email_verified: 0 });
    const suspended = await mk("sus", { app_platform: "android", app_version: "1.0.0", account_state: { suspended: true } });
    await setSettings(BASE);

    const bundle = await fetch(`${ADMIN_WEB}/static/js/bundle.js`).then((x) => x.text()).catch(() => "");
    if (!bundle.includes("localhost:4099")) {
      L.check(false, `admin app at ${ADMIN_WEB} must point at the test API (see s12 header)`);
    } else {
      const a = await L.actor("s53-admin");
      actors.push(a);
      await a.ctx.addInitScript((t) => {
        try {
          sessionStorage.setItem("token", t);
        } catch {}
      }, ADMIN);
      await a.page.goto(`${ADMIN_WEB}/version-control`, { waitUntil: "domcontentloaded" });
      await a.page.locator('[data-testid="vc-platform-android"]').waitFor({ timeout: 30000 });
      L.check(await a.page.locator(".menu-btn.bar_active", { hasText: "Version Control" }).isVisible(), "sidebar shows Version Control (active)");
      for (const id of ["vc-maintenance", "vc-legacy", "vc-platform-android", "vc-platform-ios", "vc-stats-android", "vc-campaigns", "vc-history"]) {
        L.check(await a.page.locator(`[data-testid="${id}"]`).isVisible(), `page shows ${id}`);
      }
      L.check((await a.page.locator('[data-testid="vc-android-latest"]').inputValue()) === "1.2.0", "Android latest loaded (1.2.0)");
      await a.page.locator('[data-testid="vc-android-latest"]').fill("1.3.0");
      await a.page.locator('[data-testid="vc-android-min"]').fill("2.0.0");
      await a.page.locator('[data-testid="vc-save"]').click();
      await a.page.waitForTimeout(500);
      L.check(await L.waitText(a, /minimum version can't be higher/), "minimum above latest is refused before saving");
      await a.page.locator('[data-testid="vc-android-min"]').fill("1.1.0");
      await a.page.locator('[data-testid="vc-save"]').click();
      const conf = a.page.locator('[data-testid="vc-confirm"]');
      await conf.waitFor({ timeout: 5000 }).catch(() => {});
      L.check(/Android latest 1\.2\.0 → 1\.3\.0/.test(await conf.innerText().catch(() => "")), "confirm modal lists the change in words", await conf.innerText().catch(() => ""));
      L.check(await conf.locator("#vc-email-after-save").isVisible(), "offers 'Also email Android users' when latest goes up");
      await a.page.locator('[data-testid="vc-confirm-save"]').click();
      await a.page.waitForTimeout(1500);
      const hist = await a.page.locator('[data-testid="vc-history"]').innerText();
      L.check(/Android latest: 1\.2\.0 → 1\.3\.0/.test(hist), "history table shows the saved change", hist.slice(0, 300));
      r = await call("GET", "/customer/getProfile?app_version=1.2.0", { token: cust.token, headers: NEW_ANDROID });
      L.check(r.data?.app_control?.update === "available" && r.data.app_control.latest_version === "1.3.0", "the API uses the new latest right away", r.data?.app_control);

      // maintenance switch: confirm shows a red warning; cancel keeps it off
      await a.page.locator("#vc-maintenance-switch").check();
      await a.page.locator('[data-testid="vc-save"]').click();
      await conf.waitFor({ timeout: 5000 }).catch(() => {});
      L.check(/Maintenance: ON for every platform/.test(await conf.innerText()) && (await conf.locator(".text-danger").count()) > 0, "turning maintenance on warns in red");
      await conf.locator("button", { hasText: "Cancel" }).click();
      await a.page.locator("#vc-maintenance-switch").uncheck();

      // email
      await a.page.locator('[data-testid="vc-email-android"]').click();
      const count = a.page.locator('[data-testid="vc-email-count"]');
      await a.page.waitForFunction(() => /\d+ users? will get this email/.test(document.querySelector('[data-testid="vc-email-count"]')?.innerText || ""), null, { timeout: 15000 }).catch(() => {});
      const n = Number(((await count.innerText()).match(/([\d,]+) user/) || [])[1]?.replace(/,/g, "") || 0);
      L.check(n >= 1, "preview counts the recipients", await count.innerText());
      const frame = a.page.frameLocator('[data-testid="vc-email-preview"]');
      await frame.locator("a", { hasText: "Update now" }).waitFor({ timeout: 10000 }).catch(() => {});
      L.check(await frame.locator("a", { hasText: "Update now" }).isVisible(), "email preview shows the Update now button");
      await a.page.locator('[data-testid="vc-email-kind"]').selectOption("required");
      await a.page.locator('input[placeholder="e.g. 15 December 2026"]').fill("20 December 2026");
      await a.page.waitForTimeout(1200);
      L.check(await frame.locator("text=Older versions will stop working from 20 December 2026").isVisible().catch(() => false), "required kind shows the stop date");
      const before = outbox().length;
      await a.page.locator('input[type="email"]').fill(`vc-test-${tag}@e2e.example.com`);
      await a.page.locator("button", { hasText: "Send test" }).click();
      await a.page.waitForTimeout(2000);
      const test = outbox().slice(before).find((m) => m.channel === "email" && m.to === `vc-test-${tag}@e2e.example.com`);
      L.check(test && /^\[Test\] Action needed: update Simba Tasker 1\.3\.0/.test(test.subject) && /Update now/.test(test.html), "test email sent to the typed address", test && test.subject);
      const send = a.page.locator('[data-testid="vc-email-send"]');
      await send.click();
      L.check(/Yes, send/.test(await send.innerText()), "Send asks once more (Yes, send)");
      await send.click();
      await a.page.waitForTimeout(1500);
      let camp = null;
      for (let i = 0; i < 20; i += 1) {
        const list = await admin("GET", "/app-version/email/campaigns");
        camp = (list.data?.campaigns || [])[0];
        if (camp && camp.status === "done") break;
        await new Promise((s) => setTimeout(s, 1500));
      }
      L.check(camp && camp.status === "done" && camp.platform === "android" && camp.kind === "required" && camp.sent === camp.total, "campaign finished: every email sent", camp);
      const mails = outbox().slice(before).filter((m) => m.channel === "email");
      const to = (p) => mails.some((m) => m.to === p.email);
      L.check(to(oldA), "user on Android 1.0.0 got the email");
      L.check(!to(curA), "user already on the latest (1.3.0) is skipped");
      L.check(!to(unverified) && !to(suspended), "unverified and suspended users are skipped");
      await a.page.waitForTimeout(5500);
      L.check(/required/i.test(await a.page.locator('[data-testid="vc-campaigns"]').innerText()), "campaigns table shows the send");
      r = await admin("POST", "/app-version/email/send", { platform: "android", kind: "required", audience: "below_latest" });
      L.check(!r.success && r.data?.code === "CAMPAIGN_DUPLICATE", "same email again within 24 h is refused", r);
      await L.shot(a, "s53-admin-version-control");
    }
  } catch (e) {
    L.check(false, "stage crashed", e.stack || String(e));
  } finally {
    await setSettings({
      block_legacy: false,
      maintenance: { enabled: false, platforms: [], until: null },
      platforms: { android: { min_version: "1.1.0", latest_version: "1.1.0" }, ios: { min_version: "1.1.0", latest_version: "1.1.0" } },
    }).catch(() => {});
    await L.done();
  }
})();
