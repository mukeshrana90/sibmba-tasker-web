/* Stage 49 — photo uploads on phones / in WhatsApp (client report 30 Nov 2026:
 * "insufficient memory" after picking photos at sign-up on a Samsung S23+).
 * Android closes the page while the camera / gallery app is open; in-app browsers
 * (WhatsApp) have even less memory. The web now:
 *  1 shrinks each photo right after picking (≤1600 px, 1280 px on weak phones / in-app
 *    browsers) — a 50 MP, over-10 MB phone photo is accepted, not refused;
 *  2 offers "Take photo" with the camera inside the page (no camera app);
 *  3 keeps the sign-up form + picked documents (IndexedDB) — a reload brings them back;
 *  4 shows an "open in Chrome" note inside WhatsApp / Facebook / Instagram;
 * and the API refuses giant images from the header (IMAGE_TOO_LARGE), before decoding. */
const path = require("path");
const fs = require("fs");
const L = require("./lib");
const F = require("./fleet-helpers");

const sharp = require(path.join(__dirname, "../../../sibmba-tasker-backend/node_modules/sharp"));
const BACKEND = path.join(__dirname, "../../../sibmba-tasker-backend");
const GEN = path.join(__dirname, "fixtures/gen");

const WA_UA =
  "Mozilla/5.0 (Linux; Android 14; SM-S916B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 WhatsApp/2.24.25.78";
const PHONE = { mobile: true, context: { userAgent: WA_UA, hasTouch: true, isMobile: true } };

/** Big "phone photo": noisy pixels so the JPEG stays large like a real 50 MP shot. */
async function bigPhoto(file, width, height, quality = 96) {
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tile = await sharp({ create: { width: 1024, height: 1024, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 60 } } }).png().toBuffer();
  await sharp({ create: { width, height, channels: 3, background: "#6b7a5a" } })
    .composite([{ input: tile, tile: true, blend: "over" }])
    .jpeg({ quality })
    .toFile(file);
  return file;
}

const diskOf = (url) => path.join(BACKEND, "public", String(url || "").replace(/^\/?(public\/)?/, ""));

(async () => {
  const RUN = Date.now().toString(36).slice(-6);
  const actors = [];
  const d = await L.db();
  const email = `s49.owner.${RUN}@e2e.example.com`;
  const phone = `77${String(Date.now()).slice(-7)}`;
  try {
    L.sec("49. Fixtures: 50 MP S23+-size photo (over 10 MB) + a 12 MP one");
    const huge = await bigPhoto(path.join(GEN, "s49-50mp.jpg"), 8160, 6120);
    const twelve = await bigPhoto(path.join(GEN, "s49-12mp.jpg"), 4000, 3000, 90);
    const hugeMb = fs.statSync(huge).size / 1048576;
    L.check(hugeMb > 10, "50 MP fixture is over the 10 MB limit (as a real S23+ photo can be)", `${hugeMb.toFixed(1)} MB`);
    await F.resetPeople([email]);

    L.sec("49a. WhatsApp in-app browser on a phone: note + camera buttons on step 2");
    const a = await L.actor("s49-whatsapp-phone", PHONE);
    actors.push(a);
    const p = a.page;
    await L.goto(a, "/sign-up?role=4", "form");
    await p.fill("#full_name", "Tariro Chikwanha");
    await p.fill("#company_name", "Chikwanha Transport");
    await p.fill("#email", email);
    await L.typePhone(p.locator("#phone"), "+263", phone);
    await p.fill("#password", "Passw0rd!");
    await p.fill("#confirmPassword", "Passw0rd!");
    await p.locator(".signup-step-next").click();
    const step2 = await p.locator('.signup-step[data-step="2"]').waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false);
    L.check(step2, "step 2 (business documents) opens");
    const note = p.locator('[data-testid="inapp-notice"]');
    L.check(await note.isVisible().catch(() => false), "'open in Chrome' note shows inside WhatsApp");
    L.check(/WhatsApp/.test(await note.innerText().catch(() => "")), "note names WhatsApp", await note.innerText().catch(() => ""));
    const intent = await p.locator('[data-testid="inapp-open-chrome"]').getAttribute("href").catch(() => "");
    L.check(/^intent:\/\/.+package=com\.android\.chrome/.test(intent || ""), "Open in Chrome is an Android intent link", intent);
    L.check(await p.locator('[data-testid="signup-camera-owner_id"]').isVisible().catch(() => false), "'Take photo' (in-page camera) next to each document");
    await L.shot(a, "s49-step2-whatsapp");

    L.sec("49b. A 50 MP, over-10 MB gallery photo is shrunk on the phone and accepted");
    await p.locator('input[name="logistics_owner_type"][value="company"]').check({ force: true });
    const t0 = Date.now();
    await p.locator("#biz-business_registration").setInputFiles(huge);
    const picked = await p
      .locator('[data-doc="business_registration"] .log-signup-doc__pick.has-file')
      .waitFor({ state: "visible", timeout: 30000 })
      .then(() => true)
      .catch(() => false);
    L.check(picked, "photo kept (not refused as larger than 10 MB)", `${Date.now() - t0} ms`);
    const tooBig = await p.locator(".Toastify__toast", { hasText: /larger than/i }).count();
    L.check(tooBig === 0, "no 'larger than 10 MB' message");
    // 30 Nov 2026: optional documents left sign-up — the 12 MP photo goes on the owner ID
    await p.locator("#biz-owner_id").setInputFiles(twelve);
    await p.locator('[data-doc="owner_id"] .log-signup-doc__pick.has-file').waitFor({ state: "visible", timeout: 20000 }).catch(() => {});

    L.sec("49c. Owner ID taken with the in-page camera (page never leaves the browser)");
    await p.locator('[data-testid="signup-camera-owner_id"]').click();
    const cam = await p.locator('[data-testid="photo-camera"]').waitFor({ state: "visible", timeout: 10000 }).then(() => true).catch(() => false);
    L.check(cam, "camera window opens inside the page");
    await p.locator('[data-testid="face-camera-capture"]').click({ timeout: 10000 });
    await p.locator('[data-testid="face-camera-use"]').click({ timeout: 10000 });
    const idName = (await p.locator('[data-doc="owner_id"] .log-signup-doc__file').innerText().catch(() => "")).trim();
    L.check(idName === "owner_id.jpg", "captured photo used as the Owner ID", idName);
    await p.waitForTimeout(1200); // draft save is debounced

    L.sec("49d. The phone closes the page (reload): form, step and documents come back");
    await p.reload({ waitUntil: "domcontentloaded" });
    await p.waitForSelector("form", { timeout: 15000 });
    const restored = await p.locator('[data-testid="signup-draft-restored"]').waitFor({ state: "visible", timeout: 10000 }).then(() => true).catch(() => false);
    L.check(restored, "'We kept what you had entered' message");
    L.check(await p.locator('.signup-step[data-step="2"]').isVisible().catch(() => false), "back on step 2");
    const names = {};
    for (const n of ["business_registration", "owner_id"]) {
      await p.locator(`[data-doc="${n}"] .log-signup-doc__pick.has-file`).waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
      names[n] = (await p.locator(`[data-doc="${n}"] .log-signup-doc__file`).innerText().catch(() => "")).trim();
    }
    L.check(/\.jpg$/.test(names.business_registration) && names.owner_id === "owner_id.jpg", "both documents still attached", JSON.stringify(names));
    const kept = await p.evaluate(() => JSON.parse(localStorage.getItem("formDraft:signup-4") || "{}").values || {});
    L.check(kept.email === email && kept.company_name === "Chikwanha Transport", "text fields kept", kept.email);
    L.check(!("password" in kept) && !("confirmPassword" in kept), "passwords are never stored in the draft");
    L.check(
      (await p.locator('input[name="logistics_owner_type"][value="company"]').isChecked().catch(() => false)) === true,
      "'Company' choice kept"
    );
    await L.shot(a, "s49-restored");

    L.sec("49e. Sign up: the server gets small photos");
    await p.locator(".signup-steps li").first().locator("button").click();
    await p.fill("#password", "Passw0rd!");
    await p.fill("#confirmPassword", "Passw0rd!");
    await p.locator("#terms").check({ force: true });
    await p.locator('form button[type="submit"]').first().click();
    await p.locator(".otp-option-card", { hasText: "Email" }).click({ timeout: 15000 });
    await p.locator(".otp-selection-modal__next").click();
    await p.waitForURL(/otp|verif/i, { timeout: 30000 }).catch(() => {});
    const user = await d.collection("users").findOne({ email });
    L.check(Boolean(user), "owner registered", p.url());
    const docs = user?.logistics_business_documents || [];
    L.check(docs.length === 2, "2 business documents stored", docs.map((x) => x.type).join(","));
    for (const doc of docs) {
      const file = diskOf(doc.url);
      const meta = fs.existsSync(file) ? await sharp(file).metadata() : null;
      const kb = fs.existsSync(file) ? Math.round(fs.statSync(file).size / 1024) : -1;
      L.check(
        meta && Math.max(meta.width, meta.height) <= 1280 && kb > 0 && kb < 1024,
        `${doc.type}: stored ≤1280 px (in-app browser size) and under 1 MB`,
        meta ? `${meta.width}x${meta.height} ${kb} KB` : `missing ${doc.url}`
      );
    }
    const draftLeft = await p.evaluate(() => localStorage.getItem("formDraft:signup-4"));
    const filesLeft = await p.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open("simbatasker_form_drafts", 1);
          req.onupgradeneeded = () => req.result.createObjectStore("files");
          req.onsuccess = () => {
            const k = req.result.transaction("files").objectStore("files").getAllKeys();
            k.onsuccess = () => resolve((k.result || []).filter((x) => String(x).startsWith("signup-4::")).length);
            k.onerror = () => resolve(-1);
          };
          req.onerror = () => resolve(-1);
        })
    );
    L.check(!draftLeft && filesLeft === 0, "draft and kept documents cleared after sign-up", `${draftLeft ? "fields" : ""} files=${filesLeft}`);

    L.sec("49f. Desktop Chrome: no in-app note, no camera button");
    const b = await L.actor("s49-desktop");
    actors.push(b);
    await L.goto(b, "/sign-up?role=4", "form");
    await b.page.evaluate(() => localStorage.clear());
    await L.goto(b, "/sign-up?role=4", "form");
    await b.page.fill("#full_name", "Desk Top");
    await b.page.fill("#company_name", "Desk Haulage");
    await b.page.fill("#email", `s49.desk.${RUN}@e2e.example.com`);
    await L.typePhone(b.page.locator("#phone"), "+263", `78${String(Date.now()).slice(-7)}`);
    await b.page.fill("#password", "Passw0rd!");
    await b.page.fill("#confirmPassword", "Passw0rd!");
    await b.page.locator(".signup-step-next").click();
    await b.page.locator('.signup-step[data-step="2"]').waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
    L.check(!(await b.page.locator('[data-testid="inapp-notice"]').count()), "no in-app note in a normal browser");
    L.check(!(await b.page.locator('[data-testid^="signup-camera-"]').count()), "no camera button with a mouse (desktop)");
    await b.page.evaluate(() => localStorage.clear());

    L.sec("49g. API: giant image refused from its header (IMAGE_TOO_LARGE), no 500");
    const giant = path.join(GEN, "s49-130mp.jpg");
    if (!fs.existsSync(giant)) {
      await sharp({ create: { width: 13000, height: 10000, channels: 3, background: "#777" } }).jpeg({ quality: 30 }).toFile(giant);
    }
    const r = await L.apiForm("POST", "/logistics/auth/register", {
      body: {
        full_name: "Giant Photo",
        company_name: "Giant Co",
        email: `s49.giant.${RUN}@e2e.example.com`,
        country_code: "+263",
        phone_number: `71${String(Date.now()).slice(-7)}`,
        password: "Passw0rd!",
        role: 4,
        business_docs: "1",
        logistics_owner_type: "company",
      },
      files: [["business_registration", giant], ["owner_id", twelve]],
    });
    L.check(r?.success === false && r?.data?.code === "IMAGE_TOO_LARGE", "130 MP photo → IMAGE_TOO_LARGE", `${r?.data?.code} ${r?.message}`);
    L.check(!(await d.collection("users").findOne({ email: `s49.giant.${RUN}@e2e.example.com` })), "nothing registered");

    F.pageChecks(actors);
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s49-crash").catch(() => {});
  }
  await F.resetPeople([email]).catch(() => {});
  await L.done();
})();
