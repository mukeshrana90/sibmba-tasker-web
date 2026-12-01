/* Stage 51 — the client's phone: Samsung Galaxy S23+ (SM-S916B, Android 14), sign-up link
 * opened from WhatsApp (30 Nov 2026 report: "insufficient memory" after picking photos).
 *
 * Same sign-up in three browsers on an S23+ screen (384×832 CSS px, ×2.8125):
 *   1 WhatsApp in-app viewer (Android WebView, "wv" + WhatsApp in the user agent)
 *   2 Chrome for Android
 *   3 Samsung Internet
 * Each run picks real-size S23+ camera photos (12 MP default, 50 MP mode over 10 MB) and
 * checks:
 *  - the photos are accepted and shrunk on the phone (in-app 1280 px, Chrome 1600 px);
 *  - page memory (V8 heap, via Chrome DevTools) stays low while picking and drops back;
 *  - "Android closes the tab while the camera is open": the page is closed and opened
 *    again — the form, the step and the documents come back;
 *  - the in-page camera works (no camera app);
 *  - the "open in Chrome" note only shows inside WhatsApp.
 * The WhatsApp run finishes the sign-up and checks the files the server stored.
 * Run with E2E_CHROME_ARGS="--js-flags=--max-old-space-size=160" to cap the JS heap like a
 * busy phone: the stage must not crash the page. */
const path = require("path");
const fs = require("fs");
const L = require("./lib");
const F = require("./fleet-helpers");

const sharp = require(path.join(__dirname, "../../../sibmba-tasker-backend/node_modules/sharp"));
const BACKEND = path.join(__dirname, "../../../sibmba-tasker-backend");
const GEN = path.join(__dirname, "fixtures/gen");

// Galaxy S23+ (SM-S916B): 1080 × 2340 px screen → 384 × 832 CSS px at ×2.8125
const S23 = { viewport: { width: 384, height: 832 }, deviceScaleFactor: 2.8125, isMobile: true, hasTouch: true };
const ANDROID = "Linux; Android 14; SM-S916B";
const BROWSERS = [
  {
    key: "whatsapp",
    label: "WhatsApp in-app viewer",
    ua: `Mozilla/5.0 (${ANDROID} Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 WhatsApp/2.24.25.78`,
    inApp: true,
    side: 1280,
  },
  {
    key: "chrome",
    label: "Chrome for Android",
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36`,
    inApp: false,
    side: 1600,
  },
  {
    key: "samsung",
    label: "Samsung Internet",
    ua: `Mozilla/5.0 (${ANDROID}) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36`,
    inApp: false,
    side: 1600,
  },
];

/** Camera-like JPEG: noisy pixels so the file is as big as a real S23+ shot. */
async function cameraPhoto(name, width, height, quality) {
  const file = path.join(GEN, name);
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(GEN, { recursive: true });
  const tile = await sharp({ create: { width: 1024, height: 1024, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 60 } } }).png().toBuffer();
  await sharp({ create: { width, height, channels: 3, background: "#6b7a5a" } })
    .composite([{ input: tile, tile: true, blend: "over" }])
    .jpeg({ quality })
    .toFile(file);
  return file;
}

const diskOf = (url) => path.join(BACKEND, "public", String(url || "").replace(/^\/?(public\/)?/, ""));
const mb = (b) => Math.round((b / 1048576) * 10) / 10;

/** V8 heap of the page (Chrome DevTools Performance metrics). */
async function heapMb(cdp, gc = false) {
  if (gc) await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
  const { metrics } = await cdp.send("Performance.getMetrics");
  return mb(metrics.find((m) => m.name === "JSHeapUsedSize")?.value || 0);
}

/** Highest heap seen while `work` runs (sampled every 100 ms). */
async function peakDuring(cdp, work) {
  let peak = await heapMb(cdp);
  let on = true;
  const poll = (async () => {
    while (on) {
      peak = Math.max(peak, await heapMb(cdp).catch(() => 0));
      await new Promise((r) => setTimeout(r, 100));
    }
  })();
  try {
    await work();
  } finally {
    on = false;
    await poll;
  }
  return peak;
}

async function fillStep1(page, who) {
  await page.fill("#full_name", who.name);
  await page.fill("#company_name", who.company);
  await page.fill("#email", who.email);
  await L.typePhone(page.locator("#phone"), "+263", who.phone);
  await page.fill("#password", "Passw0rd!");
  await page.fill("#confirmPassword", "Passw0rd!");
  await page.locator(".signup-step-next").click();
  return page.locator('.signup-step[data-step="2"]').waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
}

const docName = (page, doc) => page.locator(`[data-doc="${doc}"] .log-signup-doc__file`).innerText().then((t) => t.trim()).catch(() => "");
const docPicked = (page, doc, timeout = 30000) =>
  page.locator(`[data-doc="${doc}"] .log-signup-doc__pick.has-file`).waitFor({ state: "visible", timeout }).then(() => true).catch(() => false);

(async () => {
  const RUN = Date.now().toString(36).slice(-5);
  const actors = [];
  const d = await L.db();
  const emails = [];
  try {
    L.sec("51. S23+ camera photos");
    const p12 = await cameraPhoto("s51-s23-12mp.jpg", 4000, 3000, 92);
    const p50 = await cameraPhoto("s51-s23-50mp.jpg", 8160, 6120, 95);
    L.check(fs.statSync(p12).size > 3 * 1048576, "12 MP photo (S23+ default)", `${mb(fs.statSync(p12).size)} MB`);
    L.check(fs.statSync(p50).size > 10 * 1048576, "50 MP photo (S23+ 50 MP mode) is over the 10 MB limit", `${mb(fs.statSync(p50).size)} MB`);
    if (process.env.E2E_CHROME_ARGS) L.check(true, `Chrome started with ${process.env.E2E_CHROME_ARGS}`);

    for (const B of BROWSERS) {
      const who = {
        name: "Tariro Chikwanha",
        company: `Chikwanha ${B.key} Transport`,
        email: `s51.${B.key}.${RUN}@e2e.example.com`,
        phone: `77${String(Date.now()).slice(-7)}`,
      };
      emails.push(who.email);
      await F.resetPeople([who.email]);

      L.sec(`51-${B.key}. ${B.label} on a Galaxy S23+: step 2`);
      const a = await L.actor(`s51-${B.key}`, { mobile: true, viewport: S23.viewport, scale: S23.deviceScaleFactor, context: { userAgent: B.ua, isMobile: true, hasTouch: true } });
      actors.push(a);
      let page = a.page;
      let crashed = false;
      page.on("crash", () => {
        crashed = true;
      });
      await L.goto(a, "/sign-up?role=4", "form");
      await page.evaluate(() => localStorage.clear());
      await L.goto(a, "/sign-up?role=4", "form");
      L.check(await fillStep1(page, who), "step 2 (business documents) opens");
      const note = await page.locator('[data-testid="inapp-notice"]').isVisible().catch(() => false);
      L.check(note === B.inApp, B.inApp ? "'open in Chrome' note shows inside WhatsApp" : "no in-app note in a real browser", note);
      L.check(await page.locator('[data-testid="signup-camera-owner_id"]').isVisible().catch(() => false), "'Take photo' (in-page camera) on each document");
      const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      L.check(noOverflow, "fits the S23+ screen (no sideways scroll)");
      await L.shot(a, `s51-${B.key}-step2`);

      L.sec(`51-${B.key}. Gallery photos: 50 MP + 12 MP, page memory`);
      const cdp = await a.ctx.newCDPSession(page);
      await cdp.send("Performance.enable");
      const before = await heapMb(cdp, true);
      await page.locator('input[name="logistics_owner_type"][value="company"]').check({ force: true });
      const t0 = Date.now();
      const peak = await peakDuring(cdp, async () => {
        await page.locator("#biz-business_registration").setInputFiles(p50);
        await docPicked(page, "business_registration");
        // 30 Nov 2026: optional documents left sign-up — the 12 MP photo goes on the owner ID
        await page.locator("#biz-owner_id").setInputFiles(p12);
        await docPicked(page, "owner_id");
      });
      const ms = Date.now() - t0;
      const after = await heapMb(cdp, true);
      console.log(`  INFO  ${B.label}: 50 MP + 12 MP picked in ${ms} ms · JS heap ${before} → peak ${peak} → ${after} MB`);
      L.check(await docPicked(page, "business_registration", 1000), "50 MP photo accepted (shrunk, not refused as over 10 MB)", `${ms} ms`);
      L.check(await docPicked(page, "owner_id", 1000), "12 MP photo accepted");
      L.check(!(await page.locator(".Toastify__toast", { hasText: /larger than/i }).count()), "no 'larger than 10 MB' message");
      L.check(peak - before < 120, "JS heap while picking stays low (decoded pixels never sit in the page heap)", `before ${before} MB · peak ${peak} MB`);
      L.check(after - before < 25, "memory goes back down after picking (only the small copies are kept)", `before ${before} MB · after ${after} MB`);
      L.check(!crashed, "page didn't crash");

      L.sec(`51-${B.key}. In-page camera for the Owner ID`);
      await page.locator('[data-testid="signup-camera-owner_id"]').click();
      const cam = await page.locator('[data-testid="photo-camera"]').waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
      L.check(cam, "camera opens inside the page (no camera app → nothing for Android to close)");
      await page.locator('[data-testid="face-camera-capture"]').click({ timeout: 10000 }).catch(() => {});
      await page.locator('[data-testid="face-camera-use"]').click({ timeout: 10000 }).catch(() => {});
      L.check((await docName(page, "owner_id")) === "owner_id.jpg", "Owner ID taken with the camera", await docName(page, "owner_id"));
      await page.waitForTimeout(1200); // draft save is debounced

      L.sec(`51-${B.key}. Android closes the tab while the camera / gallery is open`);
      await cdp.detach().catch(() => {});
      await page.close();
      page = await a.ctx.newPage();
      a.page = page;
      page.on("crash", () => {
        crashed = true;
      });
      await L.goto(a, "/sign-up?role=4", "form");
      const back = await page.locator('[data-testid="signup-draft-restored"]').waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
      L.check(back, "reopened page: 'We kept what you had entered…'");
      L.check(await page.locator('.signup-step[data-step="2"]').isVisible().catch(() => false), "back on step 2");
      const kept = {};
      for (const doc of ["business_registration", "owner_id"]) {
        await docPicked(page, doc, 8000);
        kept[doc] = await docName(page, doc);
      }
      L.check(Object.values(kept).every((n) => /\.jpg$/.test(n)), "both documents still attached", JSON.stringify(kept));
      L.check((await page.inputValue("#email").catch(() => "")) === who.email, "email kept");
      L.check(!(await page.inputValue("#password").catch(() => "x")), "password not kept (typed again)");
      await L.shot(a, `s51-${B.key}-restored`);

      if (B.key === "whatsapp") {
        L.sec("51-whatsapp. Finish the sign-up inside WhatsApp; stored photo sizes");
        await page.locator(".signup-steps li").first().locator("button").click();
        await page.fill("#password", "Passw0rd!");
        await page.fill("#confirmPassword", "Passw0rd!");
        await page.locator("#terms").check({ force: true });
        await page.locator('form button[type="submit"]').first().click();
        await page.locator(".otp-option-card", { hasText: "Email" }).click({ timeout: 15000 });
        await page.locator(".otp-selection-modal__next").click();
        await page.waitForURL(/otp|verif/i, { timeout: 30000 }).catch(() => {});
        const user = await d.collection("users").findOne({ email: who.email });
        L.check(Boolean(user), "owner registered from WhatsApp", page.url());
        for (const doc of user?.logistics_business_documents || []) {
          const file = diskOf(doc.url);
          const meta = fs.existsSync(file) ? await sharp(file).metadata() : null;
          const kb = fs.existsSync(file) ? Math.round(fs.statSync(file).size / 1024) : -1;
          console.log(`  INFO  stored ${doc.type}: ${meta ? `${meta.width}x${meta.height}` : "?"} · ${kb} KB`);
          L.check(meta && Math.max(meta.width, meta.height) <= B.side && kb < 1024, `${doc.type}: stored ≤${B.side} px, under 1 MB`, meta ? `${meta.width}x${meta.height} · ${kb} KB` : doc.url);
        }
      } else {
        // Same picks without sending: the size the phone would upload
        const sent = await page.evaluate(async () => {
          const out = {};
          const req = indexedDB.open("simbatasker_form_drafts", 1);
          const db = await new Promise((ok, no) => {
            req.onsuccess = () => ok(req.result);
            req.onerror = () => no(req.error);
          });
          const all = await new Promise((ok) => {
            const r = db.transaction("files").objectStore("files").getAll();
            r.onsuccess = () => ok(r.result || []);
          });
          for (const e of all) for (const it of e.items || []) out[it.name] = it.blob.size;
          return out;
        });
        const biggest = Math.max(0, ...Object.values(sent));
        console.log(`  INFO  ${B.label}: kept for upload ${Object.entries(sent).map(([k, v]) => `${k} ${Math.round(v / 1024)} KB`).join(", ")}`);
        L.check(biggest > 0 && biggest < 1024 * 1024, "photos kept on the phone are under 1 MB each (what gets uploaded)", JSON.stringify(Object.fromEntries(Object.entries(sent).map(([k, v]) => [k, `${Math.round(v / 1024)} KB`]))));
        await page.evaluate(() => localStorage.clear());
      }
      L.check(!crashed, `${B.label}: page never crashed`);
      await a.ctx.close().catch(() => {});
    }
    F.pageChecks(actors);
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s51-crash").catch(() => {});
  }
  await F.resetPeople(emails).catch(() => {});
  await L.done();
})();
