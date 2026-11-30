/* Client update videos, 24–27 Nov 2026 (v2.7.75 – v2.7.78): one MP4 per change, recorded as a flow on the
 * web app + admin panel against the demo DB. Output: docs/logistics/videos/client-update-nov27/.
 * Run: ./run-nov27.sh (resets the demo DB, starts the demo API on :4099). Needs the web dev server
 * proxying to :4099 (E2E_WEB, default https://localhost:3014) and the admin dev server on :3012 → :4099.
 *   ONLY=01,04 records only those (the others still run unrecorded so the data matches).
 *   FAST=1 DEBUG_DIR=<dir> = dry run, no recording, a screenshot per caption. */
if (!/SimbaTaskerFlowDemo/.test(process.env.DB_URL || "")) { console.error("DB_URL must be the demo DB"); process.exit(2); }
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const L = require("../lib");
const F = require("../fleet-helpers");
const DOCS = require("../docs");
const { Rec, FAST, hold, say, card, pan, moveTo, patchPlaywright } = require("./recorder");

const WORK = process.env.WORK_DIR;
const OUT = path.resolve(__dirname, "../../../../docs/logistics/videos/client-update-nov27");
const ADMIN_WEB = process.env.E2E_ADMIN_WEB || "http://localhost:3012";
const VIEW = { width: 1280, height: 720 };
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
const ASSETS = path.join(__dirname, "assets");
const OID = F.OID;
const PW = "Simba@2026";
const pages = new Map();
const actors = {};
const st = {};
let video = null;
const failures = [];
const checks = [];

// Cast — fictional, Harare, @yopmail.com
const RUDO = { name: "Rudo Chikore", company: "Chikore Freight", email: "rudo.chikore@yopmail.com", phone: "772401556", cc: "+263" };
const TENDAI = { name: "Tendai Moyo", company: "Moyo Haulage (Pvt) Ltd", email: "tendai.moyo.haulage@yopmail.com", phone: "773552108", cc: "+263" };
const FARAI = { name: "Farai Ncube", company: "Ncube Transport", email: "farai.ncube@yopmail.com", phone: "774118207", cc: "+263", face: 3 };
const BLESSING = { name: "Blessing Dube", email: "blessing.dube@yopmail.com", phone: "774663219", cc: "+263" };
const RUFARO = { name: "Rufaro Zhou", email: "rufaro.zhou@yopmail.com", phone: "775230981", cc: "+263" };
const NYASHA = { name: "Nyasha Gumbo", email: "nyasha.gumbo@yopmail.com", phone: "776120344", cc: "+263" };
const NEWOWNER = { name: "Kuda Mlambo", company: "Mlambo Plant Hire", email: "kuda.mlambo@yopmail.com", phone: "777390125", cc: "+263" };
const HINO = { name: "Hino 500 Msasa", plate: "AEZ 4471", tons: "8", make: "Hino", model: "500", year: "2018", photos: [path.join(ASSETS, "hino-1.jpg"), path.join(ASSETS, "hino-2.jpg")] };
const SEDDON = { name: "Seddon Strato Workington", plate: "AFB 2290", make: "Seddon Atkinson", model: "Strato", year: 2016 };

// ───────────── actors and recording (same tooling as record-nov16.js) ─────────────
async function actor(key, label, user, { mobile = false } = {}) {
  if (actors[key]) return actors[key];
  const a = await L.actor(key, { geo: L.HARARE, viewport: mobile ? { width: 412, height: 860 } : VIEW, scale: mobile ? 2 : 1.5 });
  a.page.on("dialog", (d) => d.accept());
  // keep the role tag clear of the Services / Logistics switch (phones especially)
  await a.ctx.addInitScript((m) => {
    setInterval(() => {
      const t = document.querySelector("video-overlay")?.shadowRoot?.getElementById("tag");
      if (t && !t.dataset.moved) { t.style.left = m ? "50%" : "70%"; if (m) t.style.top = "auto", t.style.bottom = "14px"; t.dataset.moved = "1"; }
    }, 100);
  }, mobile);
  pages.set(a.page, a);
  if (pages.size === 1) patchPlaywright(pages, a.page);
  a.rec = new Rec(a, label, WORK); await a.rec.attach();
  if (user) await L.seedAuth(a, { token: L.tokenFor(user._id), user: { _id: String(user._id), role: user.role || 4, ...(user.owner_id ? { owner_id: String(user.owner_id) } : {}) } });
  actors[key] = a;
  return a;
}
async function adminActor() {
  if (actors.admin) return actors.admin;
  const a = await actor("admin", "Simba Tasker Admin");
  const token = await L.adminToken();
  await a.ctx.addInitScript((t) => { try { sessionStorage.setItem("token", t); localStorage.setItem("adminModule", "logistics"); } catch {} }, token);
  return a;
}
const recording = () => !!video?.rec;
async function rec(a) { if (recording() && !a.rec.on) await a.rec.start(); }
async function cut(a) {
  if (!recording() || !a.rec.on) return;
  await a.rec.stop();
  const part = path.join(WORK, "parts", `${video.key}-${String(video.parts.length).padStart(2, "0")}.mp4`);
  fs.mkdirSync(path.dirname(part), { recursive: true });
  a.rec.encode(part);
  for (const f of a.rec.frames) if (f.file) fs.rmSync(f.file, { force: true });
  a.rec.frames = [];
  video.parts.push(part);
}
function finishVideo() {
  if (!recording() || !video.parts.length) return;
  const list = path.join(WORK, "parts", `${video.key}.txt`);
  fs.writeFileSync(list, video.parts.map((p) => `file '${p}'`).join("\n"));
  fs.mkdirSync(OUT, { recursive: true });
  const out = path.join(OUT, `${video.key}.mp4`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out], { stdio: "inherit" });
  console.log("  →", out);
}

// ───────────── page helpers ─────────────
const settle = async (a, ms = 1200) => { await a.page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {}); await a.page.waitForTimeout(FAST ? 300 : ms); };
const clearCap = async (a) => { if (a.rec?.on) { a.rec.cap = ""; await a.page.evaluate(() => window.__v?.caption("")).catch(() => {}); } };
const go = async (a, p, waitSel) => { await clearCap(a); await L.goto(a, p, waitSel); await settle(a); };
const goAdmin = async (a, p, waitSel) => { await clearCap(a); await a.page.goto(`${ADMIN_WEB}${p}`, { waitUntil: "domcontentloaded" }); await settle(a, 1500); if (waitSel) await a.page.waitForSelector(waitSel, { timeout: 20000 }); };
async function top(a) { await a.page.evaluate((b) => window.scrollTo({ top: 0, behavior: b }), FAST ? "auto" : "smooth").catch(() => {}); await hold(a, 1100); }
async function show(a, loc, { block = "center" } = {}) {
  const l = typeof loc === "string" ? a.page.locator(loc).first() : loc.first();
  await l.evaluate((e, b) => e.scrollIntoView({ behavior: "smooth", block: b }), block, { timeout: 10000 }).catch(() => {});
  await hold(a, 900);
  const box = await l.boundingBox().catch(() => null);
  if (box) await moveTo(a, box.x + Math.min(box.width / 2, 260), box.y + Math.min(box.height / 2, 40));
}
const closeToasts = async (a) => { await a.page.evaluate(() => document.querySelectorAll(".Toastify__close-button").forEach((b) => b.click())).catch(() => {}); };
const faceSrc = (n) => `data:image/jpeg;base64,${fs.readFileSync(DOCS.face(n)).toString("base64")}`;
async function snapFace(page, n) { await page.evaluate((s) => { window.__e2eFaceSrc = s; window.__e2eCameraError = null; window.__e2eRealCamera = false; }, faceSrc(n)); }
async function cameraTake(page) {
  const c = page.locator('[data-testid="face-camera-capture"]:not([disabled])');
  await c.waitFor({ timeout: 15000 });
  await page.waitForTimeout(FAST ? 300 : 1800);
  await c.click();
  await page.waitForTimeout(FAST ? 200 : 900);
  await page.locator('[data-testid="face-camera-use"]').click();
  await page.locator('[data-testid="face-camera-use"]').waitFor({ state: "detached", timeout: 10000 });
}
function check(ok, label, extra) {
  console.log(`  ${ok ? "✔" : "✘"} ${label}${extra !== undefined && !ok ? ` — ${JSON.stringify(extra).slice(0, 300)}` : ""}`);
  checks.push({ video: video?.key, ok: !!ok, label });
  if (!ok) failures.push(`${video?.key}: ${label}`);
}
const db = () => L.db();
const userBy = async (email) => (await db()).collection("users").findOne({ email });
async function waitFor(fn, ms = 20000) { const end = Date.now() + ms; let v = await fn(); while (!v && Date.now() < end) { await new Promise((r) => setTimeout(r, 400)); v = await fn(); } return v; }
const intro = (a, n, title, para) => card(a, `Update 24–27 Nov 2026 · ${n}`, title, para);
const outro = (a, title, para) => card(a, "Done", title, para, 5500);

// ───────────── fixtures (API / DB, not filmed) ─────────────
async function fixtures() {
  st.rudo = await F.makeOwner(RUDO); // an existing, verified account (video 01)
  // Tendai: company waiting for approval, documents uploaded (video 03)
  st.tendai = await F.makeOwner(TENDAI, { approve: false, extra: { logistics_owner_type: "company" } });
  const tf = await L.businessDocFiles({ name: TENDAI.name, company: TENDAI.company });
  await L.apiForm("POST", "/logistics/business-docs", { token: st.tendai.token, body: { owner_id_kind: "national_id" }, files: [["business_registration", tf.business_registration], ["owner_id", tf.owner_id]] });
  // Farai: approved company, a truck waiting for its ZINARA check, operator Blessing on it (videos 02, 04, 06)
  st.farai = await F.makeOwner(FARAI);
  await (await db()).collection("users").updateOne({ _id: OID(st.farai._id) }, { $set: { is_verified: "1" } });
  st.seddon = await F.makeUnit(st.farai, SEDDON, { verify: false });
  st.blessing = await F.makeOperator(st.farai, BLESSING, { assets: [st.seddon._id] });
  st.blessing.owner_id = st.farai._id;
  // Rufaro: accepted the invite, hasn't done the selfie + licence yet (video 05)
  st.rufaro = await F.makeOperator(st.farai, RUFARO, { licence: false, verify: false });
  st.rufaro.owner_id = st.farai._id;
  st.nyasha = await L.makeCustomer("nov27.nyasha").catch(() => null);
  if (!st.nyasha || st.nyasha.email !== NYASHA.email) {
    const d = await db();
    await d.collection("users").deleteMany({ email: NYASHA.email });
    const _id = new L.mongoose.Types.ObjectId();
    await d.collection("users").insertOne({ _id, email: NYASHA.email, full_name: NYASHA.name, role: 1, country_code: "+263", phone_number: NYASHA.phone, email_verified: 1, account_verified: 1, is_completeProfile: 1, is_deleted: 0, createdAt: new Date() });
    st.nyasha = { _id: String(_id), token: L.tokenFor(_id), role: 1, email: NYASHA.email };
  }
}

// ───────────── the videos ─────────────
const VIDEOS = {
  async "01-signup-already-registered"() {
    const a = await actor("visitor", "New equipment owner");
    const p = a.page;
    await go(a, "/sign-up?role=logistics", "form");
    await rec(a);
    await intro(a, "1 of 6", "Sign-up: 'already registered' straight away", "The form now checks the email and phone on the first step, before any documents are uploaded.");
    await p.getByRole("button", { name: "Equipment Owner" }).click();
    await settle(a, 800);
    await p.fill("#full_name", NEWOWNER.name);
    await p.fill("#company_name", NEWOWNER.company);
    await show(a, "#email");
    await say(a, "Kuda types an email that already has a Simba Tasker account.");
    await p.fill("#email", RUDO.email);
    await p.locator("#email").blur();
    const err = p.locator(".signup-taken--email");
    check(await err.waitFor({ timeout: 10000 }).then(() => true).catch(() => false), "taken email: message under the field");
    await show(a, err);
    await say(a, "As soon as he leaves the field: 'This email is already registered. Use another email or Sign in.' Sign in opens the login page with this email filled in.", 600);
    await p.locator(".signup-step-next").click();
    await hold(a, 1200);
    check(await p.locator('.signup-step[data-step="2"]').isHidden(), "Next stays on step 1 while the email is taken");
    await say(a, "Next: business documents does not move on while the email is taken.");
    await p.fill("#email", NEWOWNER.email);
    await p.locator("#email").blur();
    await hold(a, 900);
    check(!(await err.count()), "new email: message gone");
    await say(a, "With his own email the message disappears.");
    await L.typePhone(p.locator("#phone"), "+263", NEWOWNER.phone);
    await p.fill('input[name="password"]', PW);
    await p.fill('input[name="confirmPassword"]', PW);
    await p.locator(".signup-step-next").click();
    const step2 = await p.locator('.signup-step[data-step="2"]').waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    check(step2, "free email + phone → step 2 opens");
    await settle(a, 800);
    await p.locator('input[name="logistics_owner_type"][value="individual"]').check({ force: true });
    await say(a, "Step 2 opens. Kuda registers as an individual.");
    await p.locator('select[name="owner_id_kind"]').selectOption("driving_licence");
    const biz = await L.businessDocFiles({ name: NEWOWNER.name, company: NEWOWNER.company });
    await p.locator("#biz-owner_id").setInputFiles(biz.owner_id);
    await hold(a, 800);
    const cat = p.locator('[data-testid="licence-category"]').first();
    check(await cat.isVisible().catch(() => false), "driving licence owner ID: Ordinary / Commercial shown");
    await show(a, cat);
    await say(a, "His owner ID is his driving licence. The new 'Licence type' choice appears: Ordinary or Commercial.", 400);
    check((await p.locator('input[name="owner_id_expires"]').count()) === 0, "Ordinary: no date asked");
    await say(a, "Ordinary is chosen by default. Zimbabwe licences are open-ended, so no date is asked.");
    await cat.locator('[data-value="commercial"]').click();
    await hold(a, 800);
    await show(a, 'input[name="owner_id_expires"]');
    await say(a, "Only a commercial licence has a retest date, so 'Retest / expiry date' appears when Commercial is picked.");
    await cat.locator('[data-value="ordinary"]').click();
    await hold(a, 900);
    await outro(a, "Checked on step 1", "A taken email or phone is caught before any upload. A driving licence asks Ordinary (no date) or Commercial (retest date).");
    await cut(a);
  },

  async "02-add-truck-shorter-form"() {
    const a = await actor("farai", "Owner · Farai Ncube", st.farai);
    const p = a.page;
    await go(a, "/logistics/owner/fleet/add", "form.log-fleet-form");
    await rec(a);
    await intro(a, "2 of 6", "Add a truck: the shorter form", "Since 24 Nov the Add form asks only what is needed to list the truck. Farai drives this truck himself.");
    await p.fill('input[placeholder="Truck 1"]', HINO.name);
    await p.fill('input[placeholder="e.g. AEB 1234"]', HINO.plate);
    await p.fill('input[placeholder="15"]', HINO.tons).catch(() => {});
    await p.fill('input[placeholder="Isuzu"]', HINO.make);
    await p.fill('input[placeholder="FVZ"]', HINO.model);
    await p.fill('input[placeholder="2019"]', HINO.year);
    await show(a, ".log-carriage-row");
    await say(a, "Carriage length, width and height now sit on one row. 'Needs operator', 'Operators needed' and 'Operating range' are gone from Add.");
    await L.pickLocation(a, 0, "Msasa, Harare");
    await p.locator("form.log-fleet-form .log-photo-slot--add input[type=file]").first().setInputFiles(HINO.photos);
    await hold(a, 800);
    await show(a, ".log-who-operates");
    check(await p.locator('[data-testid="operated-by-self"] input').isChecked(), "'I operate it myself' selected by default");
    await say(a, "'Who operates this?' shows 'I operate it myself', already selected. Other choices sit behind 'Someone else will operate it'.");
    await p.locator('[data-testid="operated-by-more"]').click();
    await hold(a, 900);
    await show(a, ".log-who-operates");
    await say(a, "That link opens Invite a new operator, One of my operators and Decide later.");
    await p.locator('[data-testid="operated-by-self"]').click();
    await hold(a, 700);
    const setup = p.locator('[data-testid="owner-operator-setup"]').first();
    await show(a, setup);
    await say(a, "Farai does the one-time setup: a live selfie and his driving licence.");
    await snapFace(p, FARAI.face);
    await setup.locator('[data-testid="face-photo-take"]').first().click();
    await cameraTake(p);
    const licRow = L.docRow(p, "Driving / plant licence").first();
    await licRow.locator('input[type="file"]').setInputFiles(await L.docFile("licence", { holder: FARAI.name, face: DOCS.face(FARAI.face), kind: "vehicle" }));
    await hold(a, 800);
    await show(a, licRow);
    check((await licRow.locator('[data-testid="licence-expiry"]').count()) === 0, "owner licence: Ordinary, no date field");
    await say(a, "His licence is Ordinary, open-ended, so there is no date to pick.");
    await setup.locator('[data-testid="owner-operator-save"]').click();
    await L.waitText(a, /Simba Tasker will check your documents/, 15000);
    await settle(a, 900); await closeToasts(a);
    const rego = L.docRow(p, "Road licence").first();
    await show(a, rego);
    check((await L.docRow(p, "Roadworthy").count()) === 0 && (await L.docRow(p, "Insurance").count()) === 0, "truck asks only for the ZINARA");
    await say(a, "The truck asks only for the road licence (ZINARA). Other papers can be added later on the truck's page.");
    await rego.locator('input[type="file"]').setInputFiles(await L.docFile("rego", { owner: FARAI.company, holder: FARAI.name, plate: HINO.plate, make: HINO.make, model: HINO.model, year: HINO.year, kind: "vehicle", expires: DOCS.addMonths(11) }));
    await L.pickDate(p, rego.locator(".log-doc-row__expiry input"), 11, 20);
    await hold(a, 600);
    await p.locator('form.log-fleet-form button[type="submit"]').click();
    check(await L.waitText(a, /Vehicle added/, 25000), "truck saved");
    await settle(a, 1500); await closeToasts(a);
    const unit = await (await db()).collection("logistics_assets").findOne({ registration: { $in: [HINO.plate, HINO.plate.replace(/\s+/g, "")] } });
    st.hino = { _id: String(unit._id), name: HINO.name };
    await outro(a, "Truck added", "One short form. The truck, Farai's selfie and licence now wait for Simba Tasker's check.");
    await cut(a);
  },

  async "03-admin-verified-badge-automatic"() {
    const a = await adminActor();
    const p = a.page;
    await goAdmin(a, `/logistics-owner/${st.tendai._id}`, '[data-testid="verified-badge-auto"]');
    await rec(a);
    await intro(a, "3 of 6", "The Verified badge is automatic", "The admin no longer sets the badge by hand. It follows the document checks.");
    const box = p.locator('[data-testid="verified-badge-auto"]');
    await show(a, box);
    check((await box.getAttribute("data-on")) === "0", "pending company: badge not yet");
    await say(a, "Moyo Haulage is waiting for approval. The Account box says 'Verified badge: not yet' and lists what is missing. There is no 'Set Verified Badge' button any more.", 600);
    const approve = p.locator("button.log-approve-btn");
    await show(a, approve);
    await say(a, "The admin checks the business registration and the owner ID, then approves the company.");
    await approve.click();
    await p.locator(".log-approve-modal .log-approve-confirm").click();
    await settle(a, 2000); await closeToasts(a);
    const on = await waitFor(async () => Number((await userBy(TENDAI.email))?.is_verified) === 1);
    check(on, "approval with verified documents → badge on");
    await p.reload({ waitUntil: "domcontentloaded" }); await settle(a, 1500);
    await show(a, box);
    await say(a, "The badge turns on by itself: 'Verified badge: on'. Moyo Haulage is told in a notification.", 600);
    await goAdmin(a, "/logistics-owners", "table");
    const row = p.locator("tbody tr", { hasText: TENDAI.email }).first();
    await p.locator('input[type="search"]').first().fill(TENDAI.email).catch(() => {});
    await settle(a, 1500);
    await show(a, row.locator(".log-badge-auto"));
    await say(a, "The owners list shows the badge as a status, not a button.");
    await outro(a, "No manual badge", "On when the company is approved and its documents are verified. Off by itself if a document is pending, rejected or expired.");
    await cut(a);
  },

  async "04-unit-papers-and-go-live"() {
    const o = await actor("blessing", "Operator · Blessing Dube", st.blessing);
    await go(o, "/logistics/driver", ".log-unit-pick__btn");
    await rec(o);
    await intro(o, "4 of 6", "Going live waits for the truck's papers — then unlocks at once", "A truck customers can't see (ZINARA waiting for the check) can't go live. When Simba Tasker verifies it, the page unlocks by itself.");
    const strip = o.page.locator('[data-testid="unit-not-ready-reason"]');
    await show(o, strip);
    check(await strip.isVisible().catch(() => false), "operator: 'can't go live yet' strip");
    await say(o, "Blessing's truck still waits for the ZINARA check. The status picker offers only Offline and says why.", 600);
    await o.page.locator(".log-unit-pick__btn").first().click();
    await hold(o, 900);
    await show(o, '[data-testid="unit-pick-not-ready"]');
    await say(o, "In the unit list the truck carries a small chip: 'Awaiting document check'.");
    await o.page.keyboard.press("Escape").catch(() => {});
    await cut(o);

    const a = await adminActor();
    await goAdmin(a, `/logistics-owner/${st.farai._id}`, "button");
    await rec(a);
    await say(a, "In the admin panel, Simba Tasker opens Ncube Transport, Equipment tab.");
    await a.page.getByRole("button", { name: "Equipment", exact: true }).first().click();
    await settle(a, 1200);
    const seddonRow = a.page.locator("tr", { hasText: SEDDON.name }).first();
    const seddonRego = seddonRow.locator('.log-doc-item[data-doc-type="rego"]').first();
    await show(a, seddonRego);
    await say(a, "The Seddon's ZINARA is waiting for the check. The admin verifies it.");
    await seddonRego.locator(".log-doc-verify").click();
    await settle(a, 1500);
    await cut(a);

    await rec(o);
    const t0 = Date.now();
    const cleared = await strip.waitFor({ state: "detached", timeout: 40000 }).then(() => true).catch(() => false);
    check(cleared, `operator page unlocked without a reload (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    await hold(o, 800);
    await say(o, "Blessing's page unlocks by itself, with the notification 'You can go live'. No reload needed.", 600);
    const sel = o.page.locator("select").filter({ has: o.page.locator('option[value="available_now"]') }).first();
    await sel.selectOption("available_now").catch(() => {});
    await o.page.getByRole("button", { name: /Update status/ }).click().catch(() => {});
    await settle(o, 1500);
    await say(o, "She sets Available now — customers can book the truck.");
    await outro(o, "Live right after approval", "Before: the page needed a reload, which looked like a 2–3 minute delay. Now it updates the moment the papers are verified.");
    await cut(o);
  },

  async "05-operator-licence-ordinary-commercial"() {
    const a = await actor("rufaro", "Operator · Rufaro Zhou", st.rufaro);
    const p = a.page;
    await go(a, "/logistics/driver/setup", '[data-testid="operator-setup"]');
    await rec(a);
    await intro(a, "5 of 6", "Operator licence: Ordinary or Commercial", "Most Zimbabwe licences are open-ended. Only commercial drivers have a retest date.");
    const root = p.locator('[data-testid="operator-setup"]');
    await say(a, "Rufaro accepted the invite. First she takes a live selfie.");
    await snapFace(p, 2);
    await root.locator('[data-testid="face-photo-take"]').first().click();
    await cameraTake(p);
    const licRow = root.locator('[data-doc-anchor="licence"]').first();
    await licRow.locator('.log-doc-row__add input[type="file"]').setInputFiles(await L.docFile("licence", { holder: RUFARO.name, face: DOCS.face(2), kind: "vehicle" }));
    await hold(a, 900);
    await show(a, licRow);
    const ord = licRow.locator('[data-testid="licence-category"] [data-value="ordinary"]');
    check((await ord.getAttribute("aria-checked")) === "true", "Ordinary chosen by default");
    await say(a, "She attaches her driving licence. 'Licence type' shows Ordinary, chosen by default, and no date is asked.", 400);
    await licRow.locator('[data-testid="licence-category"] [data-value="commercial"]').click();
    await hold(a, 900);
    await show(a, licRow.locator('[data-testid="licence-expiry"]'));
    check(await licRow.locator('[data-testid="licence-expiry"]').isVisible(), "Commercial shows 'Retest / expiry date'");
    await say(a, "For a commercial licence, 'Retest / expiry date' appears and is required. Reminders go out before it.");
    await licRow.locator('[data-testid="licence-category"] [data-value="ordinary"]').click();
    await hold(a, 900);
    await say(a, "Her licence is ordinary, so she switches back. No date, nothing to remember.");
    await root.locator('[data-testid="operator-setup-save"]').click();
    const left = await p.waitForURL((u) => !/\/setup/.test(new URL(u).pathname), { timeout: 20000 }).then(() => true).catch(() => false);
    const lic = ((await userBy(RUFARO.email))?.logistics_documents || []).find((x) => x.type === "licence");
    check(left && lic?.licence_category === "ordinary" && !lic?.expires, "saved as ordinary, no date");
    await settle(a, 1500);
    await say(a, "Saved. Simba Tasker checks the selfie and licence as before.");
    await outro(a, "No calendar for ordinary licences", "The same choice is on every licence: operator setup, the owner's own licence, the operator form and a driving-licence owner ID.");
    await cut(a);
  },

  async "06-owner-screens-on-a-job"() {
    // Farai's own truck verified (selfie, licence, ZINARA) so he can drive it
    await F.verifySelfOperator(st.farai);
    await L.verifyDocs("asset", st.hino._id, { roadworthy: false });
    const a = await actor("farai", "Owner · Farai Ncube", st.farai);
    const p = a.page;
    await go(a, `/logistics/owner/fleet/${st.hino._id}`, '[data-testid="use-unit-myself"]');
    await rec(a);
    await intro(a, "6 of 6", "Owner screens while you drive", "When the owner uses a truck himself, the page keeps only what he needs.");
    await show(a, '[data-testid="use-unit-myself"]');
    await say(a, "Farai's truck is verified. He presses 'Use this unit myself'.");
    await p.locator('[data-testid="use-unit-myself"]').first().click();
    await p.locator('[data-testid="unit-owner-operating"]').first().waitFor({ timeout: 15000 });
    await settle(a, 1000); await closeToasts(a);
    await show(a, '[data-testid="unit-owner-operating"]');
    check(!(await p.getByRole("button", { name: /Manage operators/ }).count()), "operator management hidden while the owner drives");
    await say(a, "'You are operating this'. Manage operators, the operator list and Add operator are hidden while he drives.", 600);
    // a customer job, quoted and accepted (API), first trip step
    const job = await F.postJob(st.nyasha, { goods: "Building sand" });
    const q = await F.quote(st.farai, job, st.hino._id);
    await F.acceptQuote(st.nyasha, job, q?.data?.quote?._id);
    await F.setStatus(st.farai, job, 2, { coordinates: [F.LNG, F.LAT] });
    await p.reload({ waitUntil: "domcontentloaded" }); await settle(a, 1500);
    const chip = p.locator('[data-testid="unit-owner-operating"]').first();
    await show(a, chip);
    check((await chip.getAttribute("class")).includes("log-chip--live"), "on a job: chip pulses");
    await say(a, "Nyasha's job is accepted and Farai is on the way. The chip now pulses, and 'View job' and 'Open dashboard' are clear buttons.", 800);
    await cut(a);
    const m = await actor("faraiPhone", "Owner · Farai Ncube (phone)", st.farai, { mobile: true });
    await go(m, "/logistics/owner/fleet", ".log-fleet-table tbody tr");
    await rec(m);
    await show(m, ".log-fleet-table tbody tr", { block: "start" });
    await say(m, "On a phone, My Vehicles shows each truck as a card — no sideways scrolling.");
    await pan(m, 450);
    await go(m, "/logistics/owner/operators", "tbody tr");
    await show(m, "tbody tr", { block: "start" });
    await say(m, "Operators, Availability and Equipment are cards on the phone too.");
    await pan(m, 400);
    await go(m, `/logistics/owner/fleet/${st.seddon._id}`, ".log-detail-grid");
    await show(m, ".log-detail-grid");
    await say(m, "A truck's Details read as one list: label on the left, value on the right.");
    await outro(m, "Simpler owner screens", "Owner on a job: pulse + View job. Phones: cards, no sideways scroll.");
    await cut(m);
  },
};

(async () => {
  let code = 0;
  try {
    await L.db();
    {
      const { Admin } = require(path.join(F.BACKEND, "src/models"));
      const ad = await Admin.findOne({});
      if (ad) { ad.email = "admin.simba@yopmail.com"; ad.password = PW; ad.full_name = "Simba Tasker Admin"; await ad.save(); }
    }
    await fixtures();
    for (const [key, fn] of Object.entries(VIDEOS)) {
      video = { key, parts: [], rec: !FAST && (!ONLY.length || ONLY.some((o) => key.startsWith(o))) };
      console.log(`▶ ${key}${video.rec ? "" : " (not recorded)"}`, new Date().toTimeString().slice(0, 8));
      await fn();
      finishVideo();
    }
  } catch (e) {
    code = 1;
    console.error("✘", e.message.split("\n").slice(0, 4).join(" | "));
    const dbg = process.env.DEBUG_DIR || WORK;
    for (const [n, a] of Object.entries(actors)) { await a.page.screenshot({ path: path.join(dbg, `FAIL-${n}.jpg`), type: "jpeg", quality: 70 }).catch(() => {}); console.error(n, a.page.url()); if (a.errors?.length) console.error(a.errors.slice(-3)); }
  }
  fs.writeFileSync(path.join(WORK, "nov27-checks.json"), JSON.stringify(checks, null, 2));
  console.log(failures.length ? `\n${failures.length} check(s) failed:\n - ${failures.join("\n - ")}` : "\nall checks passed");
  await L.done().catch(() => {});
  try { fs.unlinkSync(path.join(__dirname, "..", "results-record-nov27.js.json")); } catch {}
  process.exit(code || (failures.length ? 3 : 0));
})();
