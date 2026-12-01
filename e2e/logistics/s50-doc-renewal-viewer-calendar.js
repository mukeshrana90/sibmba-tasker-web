/* Stage 50 — client items C, D, E (30 Nov 2026, v2.7.82).
 * D  Replacing a document before it expires: the renewal waits beside the valid copy, the
 *    unit stays live and visible; verify → one record with the new expiry; reject → the
 *    valid copy still counts; the old copy really expiring with the renewal still waiting →
 *    stopped as before.
 * C  Documents open in an in-page viewer: a PDF is drawn (canvas pages, no endless loader),
 *    a Word file offers Download (served as an attachment), an image shows.
 * E  Expiry calendar: month + year chosen directly, quick "+1 year", phone = centred window;
 *    sign-up uses it instead of the phone's date wheel. */
const path = require("path");
const fs = require("fs");
const L = require("./lib");
const F = require("./fleet-helpers");

const { OID } = F;
const DAY = 864e5;
const ymdIn = (days) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const dmy = (ymd) => ymd.split("-").reverse().join("/");

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "") + Date.now().toString(36).slice(-4);
  const d = await L.db();
  const actors = [];
  const base = 776000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const regos = async (unitId) =>
    ((await d.collection("logistics_assets").findOne({ _id: OID(unitId) }))?.documents || []).filter((x) => x.type === "rego");
  const setCurrentRego = (unitId, patch) =>
    d.collection("logistics_assets").updateOne(
      { _id: OID(unitId) },
      { $set: Object.fromEntries(Object.entries(patch).map(([k, v]) => [`documents.$[c].${k}`, v])) },
      { arrayFilters: [{ "c.type": "rego", "c.replaces": { $exists: false } }] }
    );
  const opState = async (id) => (await d.collection("users").findOne({ _id: OID(id) }))?.logistics_availability?.state;
  const sweep = () => F.backend(`const s=require("./src/utils/logistics/availabilityExpiry");return s.processNotReadyLive()`);
  const authAs = async (name, who, opts) => {
    const a = await L.actor(name, opts);
    actors.push(a);
    await L.seedAuth(a, { token: who.token, user: { _id: who._id, role: 4, owner_id: who.owner_id || null } });
    return a;
  };
  // Admin check of the waiting renewal only (by its _id), like the admin panel's buttons
  const reviewRenewal = async (unitId, status, reason = "") => {
    const ren = (await regos(unitId)).find((x) => x.replaces);
    if (!ren) return { error: "no renewal" };
    return L.api("POST", "/admin/logistics/documents/review", {
      token: await L.adminToken(),
      body: { subject: "asset", id: String(unitId), doc_id: String(ren._id), status, ...(reason ? { reason } : {}) },
    });
  };
  const apiRenew = async (owner, unitId, file, expiresYmd) =>
    L.apiForm("PATCH", `/logistics/asset/${unitId}`, {
      token: owner.token,
      body: { document_types: ["rego"], document_expires: [expiresYmd], document_names: [path.basename(file)] },
      files: [["documents", file]],
    });

  try {
    L.sec("50. Fixtures: a live truck whose ZINARA expires in 20 days");
    const pOwner = { ...C.slot("owner", "s50", 0), name: "Rumbidzai Moyo", company: "Moyo Haulage", email: `s50.owner.${tag}@${C.DOMAIN}`, phone: num(1) };
    const opEmail = `s50.op.${tag}@${C.DOMAIN}`;
    await F.resetPeople([pOwner.email, opEmail]);
    const owner = await F.makeOwner(pOwner);
    const unit = await F.makeUnit(owner, { name: "Hino 500 Msasa", plate: `AGR${String(base).slice(-4)}`, make: "Hino", model: "500", year: 2018 });
    const op = await F.makeOperator(owner, { name: "Tinashe Banda", email: opEmail, cc: pOwner.cc, phone: num(2) }, { assets: [unit._id] });
    op.owner_id = owner._id;
    await setCurrentRego(unit._id, { expires: new Date(`${ymdIn(20)}T00:00:00Z`) });
    let r = await F.goLive(op, unit._id);
    L.check(r?.success !== false, "operator live on the truck", r?.message);
    const customer = await L.makeCustomer(`s50-${tag}`);
    // Search returns at most 50 per page — look through every page
    const visible = async () => {
      for (let page = 1; page <= 20; page++) {
        const rows = (await L.api("GET", `/logistics/assets/search?kind=vehicle&limit=50&page=${page}`, { token: customer.token }))?.data?.data || [];
        if (rows.some((x) => String(x.asset_id || x._id) === unit._id)) return true;
        if (rows.length < 50) return false;
      }
      return false;
    };
    L.check(await visible(), "customers can see the truck");

    L.sec("50a. D — unit page: 'Upload renewal' 20 days before expiry, calendar choices (E)");
    const ow = await authAs("s50-owner", owner);
    await L.goto(ow, `/logistics/owner/fleet/${unit._id}`, ".log-doc-list");
    const regoRow = ow.page.locator('li[data-doc-anchor="rego"]').first();
    const replaceBtn = regoRow.locator('[data-testid="doc-replace"]');
    L.check(await replaceBtn.isVisible().catch(() => false), "Replace button shows inside the renewal window");
    L.check(/Upload renewal/.test(await replaceBtn.innerText().catch(() => "")), "button reads 'Upload renewal'", await replaceBtn.innerText().catch(() => ""));
    const renewPdf = await L.docFile("rego", { owner: owner.company, plate: "AGR" + String(base).slice(-4), kind: "vehicle", expires: new Date(Date.now() + 380 * DAY) });
    await replaceBtn.locator("input[type=file]").setInputFiles(renewPdf);
    const confirm = ow.page.locator('[data-testid="doc-replace-confirm"]');
    await confirm.waitFor({ timeout: 10000 });
    L.check(/stays valid until/.test(await confirm.innerText()), "says the current copy stays valid while it's checked", await confirm.innerText());
    // E: calendar with month + year dropdowns and quick picks
    await confirm.locator(".log-dp-input").click();
    const cal = ow.page.locator(".log-datepicker").last();
    await cal.waitFor({ timeout: 5000 });
    L.check(await cal.locator('select[aria-label="Month"]').isVisible(), "calendar: month dropdown");
    L.check(await cal.locator(".log-dp-year__btn").isVisible(), "calendar: year button");
    L.check((await cal.locator(".log-dp-quick__chip").count()) === 5, "calendar: 5 quick picks (+6 months … +5 years)");
    await cal.locator('.log-dp-quick__chip[data-months="12"]').click();
    const oneYear = new Date();
    oneYear.setFullYear(oneYear.getFullYear() + 1);
    const pad = (n) => String(n).padStart(2, "0");
    const wantOneYear = `${pad(oneYear.getDate())}/${pad(oneYear.getMonth() + 1)}/${oneYear.getFullYear()}`;
    L.check((await confirm.locator(".log-dp-input").inputValue()) === wantOneYear, "'+1 year' sets the date a year ahead", await confirm.locator(".log-dp-input").inputValue());
    // Year + month directly, 3 years ahead (4 taps: open, year, year, month… then the day)
    const target = ymdIn(3 * 365 + 40);
    await L.setDateInput(ow.page, confirm.locator(".log-dp-input"), target);
    L.check((await confirm.locator(".log-dp-input").inputValue()) === dmy(target), "year + month chosen directly (3 years ahead)", await confirm.locator(".log-dp-input").inputValue());
    await L.shot(ow, "s50-renewal-confirm");
    await confirm.locator('[data-testid="doc-replace-upload"]').click();
    L.check(await L.waitText(ow, /Renewal uploaded/, 10000), "toast: 'Renewal uploaded — the current copy keeps counting…'");
    const note = ow.page.locator('li[data-doc-anchor="rego"] [data-testid="doc-renewal"]').first();
    L.check(await note.waitFor({ timeout: 10000 }).then(() => true).catch(() => false), "renewal shown under the ZINARA");
    L.check((await note.getAttribute("data-status")) === "pending" && /keeps counting until/.test(await note.innerText()), "'waiting for Simba Tasker's check — current copy keeps counting'", await note.innerText().catch(() => ""));
    L.check(!(await regoRow.locator('[data-testid="doc-replace"]').count()), "no second Replace button while it waits");
    L.check((await ow.page.locator('li[data-doc-anchor="rego"]').count()) === 1, "one ZINARA row (renewal not listed twice)");
    let copies = await regos(unit._id);
    const current = copies.find((x) => !x.replaces);
    const renewal = copies.find((x) => x.replaces);
    L.check(copies.length === 2 && current?.review?.status === "verified" && renewal?.review?.status === "pending" && String(renewal.replaces) === String(current._id), "DB: valid copy kept + pending renewal linked to it", copies.map((x) => `${x.review?.status}${x.replaces ? "→" : ""}`));
    L.check(renewal && new Date(renewal.expires).toISOString().slice(0, 10) === target, "renewal carries the new expiry", renewal?.expires);
    await L.shot(ow, "s50-renewal-waiting");

    L.sec("50b. D — the truck keeps working while the renewal waits");
    const sw = sweep();
    L.check(!sw?.crash, "5-min sweep ran", sw);
    L.check((await opState(op._id)) === "available_now", "operator still live after the sweep", await opState(op._id));
    L.check(await visible(), "customers still see the truck");
    const dash = await L.api("GET", "/logistics/operator-dashboard", { token: op.token });
    const du = (dash?.data?.assigned_assets || []).find((u) => String(u._id) === unit._id);
    L.check(du && du.unit_block === null, "unit_block null", du?.unit_block);
    const ownView = await L.api("GET", `/logistics/asset/${unit._id}`, { token: owner.token });
    const cur = (ownView?.data?.asset?.documents || []).find((x) => x.type === "rego" && !x.replaces);
    L.check(cur?.replacement?.status === "pending" && !cur.blocking, "API: current copy carries replacement {status: pending}, not blocking", cur?.replacement);

    L.sec("50c. D — Simba verifies the renewal → one record, new expiry");
    r = await reviewRenewal(unit._id, "verified");
    L.check(r?.success !== false, "admin verified the renewal", r?.message);
    copies = await regos(unit._id);
    L.check(copies.length === 1 && copies[0].url === renewal.url && !copies[0].replaces && copies[0].review?.status === "verified", "one ZINARA left: the new file, verified", copies.map((x) => x.url));
    L.check(new Date(copies[0].expires).toISOString().slice(0, 10) === target, "record shows the new expiry", copies[0]?.expires);
    L.check((await opState(op._id)) === "available_now", "still live");
    await ow.page.reload({ waitUntil: "domcontentloaded" });
    await ow.page.waitForSelector(".log-doc-list", { timeout: 15000 });
    L.check(!(await ow.page.locator('[data-testid="doc-renewal"]').count()), "renewal note gone");
    L.check(/Valid until/.test(await ow.page.locator('li[data-doc-anchor="rego"]').first().innerText()), "chip: Valid until <new date>");

    L.sec("50d. D — a rejected renewal leaves the valid copy in place");
    await setCurrentRego(unit._id, { expires: new Date(`${ymdIn(10)}T00:00:00Z`) });
    r = await apiRenew(owner, unit._id, renewPdf, ymdIn(400));
    L.check(r?.success !== false, "renewal uploaded through the API", r?.message);
    r = await reviewRenewal(unit._id, "rejected", "Not readable — please upload a clear copy");
    L.check(r?.success !== false, "admin rejected the renewal", r?.message);
    copies = await regos(unit._id);
    L.check(copies.length === 2 && copies.some((x) => !x.replaces && x.review?.status === "verified"), "valid copy still there", copies.map((x) => x.review?.status));
    sweep();
    L.check((await opState(op._id)) === "available_now", "operator still live");
    await ow.page.reload({ waitUntil: "domcontentloaded" });
    await ow.page.waitForSelector(".log-doc-list", { timeout: 15000 });
    const rej = ow.page.locator('li[data-doc-anchor="rego"] [data-testid="doc-renewal"]').first();
    L.check((await rej.getAttribute("data-status").catch(() => "")) === "rejected" && /Not readable/.test(await rej.innerText().catch(() => "")), "'Renewal rejected' with the reason");
    L.check(await ow.page.locator('li[data-doc-anchor="rego"] [data-testid="doc-replace"]').isVisible().catch(() => false), "Replace button back to upload again");

    L.sec("50e. D — old copy really expires while the renewal waits → stopped");
    r = await apiRenew(owner, unit._id, renewPdf, ymdIn(400));
    copies = await regos(unit._id);
    L.check(copies.length === 2 && copies.filter((x) => x.replaces).length === 1, "new renewal replaced the rejected one (only one waits)", copies.length);
    await setCurrentRego(unit._id, { expires: new Date(`${ymdIn(-1)}T00:00:00Z`) });
    sweep();
    L.check((await opState(op._id)) === "offline", "operator taken offline once the old copy expired", await opState(op._id));
    L.check(!(await visible()), "customers no longer see the truck");
    await reviewRenewal(unit._id, "verified");
    copies = await regos(unit._id);
    L.check(copies.length === 1 && copies[0].review?.status === "verified", "verify → one valid ZINARA again");
    r = await F.goLive(op, unit._id);
    L.check(r?.success !== false, "operator can go live again", r?.message);

    L.sec("50f. C — documents open in the page on a phone (PDF, Word, image)");
    const docx = path.join(__dirname, "fixtures/gen/ownership-papers.docx");
    if (!fs.existsSync(docx)) fs.writeFileSync(docx, Buffer.from("PK\u0003\u0004 test docx body"));
    const photo = (await L.photoFixtures({ plate: "AGR" }))[0];
    r = await L.apiForm("PATCH", `/logistics/asset/${unit._id}`, {
      token: owner.token,
      body: { document_types: ["ownership", "insurance"], document_expires: ["", ymdIn(300)], document_names: ["ownership-papers.docx", "insurance.jpg"] },
      files: [["documents", docx], ["documents", photo]],
    });
    L.check(r?.success !== false, "Word ownership papers + photo insurance added", r?.message);
    const ph = await authAs("s50-owner-phone", owner, { mobile: true, context: { hasTouch: true, isMobile: true } });
    await L.goto(ph, `/logistics/owner/fleet/${unit._id}`, ".log-doc-list");
    const openIn = (type) => ph.page.locator(`li[data-doc-anchor="${type}"] [data-testid="doc-open"]`).first();
    await openIn("rego").click();
    const viewer = ph.page.locator('[data-testid="doc-viewer"]');
    L.check(await viewer.waitFor({ timeout: 8000 }).then(() => true).catch(() => false), "PDF: viewer opens in the page (no new tab)");
    const page1 = await ph.page.locator('[data-testid="doc-viewer-page"]').first().waitFor({ timeout: 25000 }).then(() => true).catch(() => false);
    L.check(page1, "PDF: page drawn (canvas), not stuck loading");
    L.check(/page/.test(await ph.page.locator('[data-testid="doc-viewer-count"]').innerText().catch(() => "")), "PDF: page count shown");
    L.check(!(await ph.page.locator('[data-testid="doc-viewer-error"]').count()), "PDF: no error");
    {
      // The viewer's own title + close button must be on top (not under the sticky app bar)
      const onTop = await ph.page.evaluate(() => {
        const btn = document.querySelector('.log-doc-viewer .btn-close');
        if (!btn) return false;
        const r = btn.getBoundingClientRect();
        const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el === btn || btn.contains(el);
      });
      L.check(onTop, "PDF: close button visible above the app bar");
    }
    await L.shot(ph, "s50-viewer-pdf");
    await ph.page.keyboard.press("Escape");
    await openIn("ownership").click();
    L.check(await ph.page.locator('[data-testid="doc-viewer-fallback"]').waitFor({ timeout: 8000 }).then(() => true).catch(() => false), "Word: clear 'can't be shown here' message");
    L.check(await ph.page.locator('[data-testid="doc-viewer-download"]').isVisible(), "Word: Download button");
    await L.shot(ph, "s50-viewer-word");
    await ph.page.keyboard.press("Escape");
    await openIn("insurance").click();
    const img = ph.page.locator('[data-testid="doc-viewer-image"]');
    await img.waitFor({ timeout: 8000 }).catch(() => {});
    await ph.page.waitForFunction(() => document.querySelector('[data-testid="doc-viewer-image"]')?.naturalWidth > 0, null, { timeout: 10000 }).catch(() => {});
    L.check(await img.evaluate((el) => el.naturalWidth > 0).catch(() => false), "image: shown in the viewer");
    await ph.page.keyboard.press("Escape");
    const docs = (await L.api("GET", `/logistics/asset/${unit._id}`, { token: owner.token }))?.data?.asset?.documents || [];
    const wordUrl = docs.find((x) => x.type === "ownership")?.url;
    const head = await fetch(`${L.API}/public${String(wordUrl).replace(/^\/public/, "")}`, { method: "HEAD" }).catch(() => null);
    L.check(/attachment/.test(head?.headers?.get("content-disposition") || "") && /ownership-papers\.docx/.test(head?.headers?.get("content-disposition") || ""), "API serves the Word file as a download with its name", head?.headers?.get("content-disposition"));

    L.sec("50g. E — phone calendar opens as a centred window; sign-up uses it");
    const sg = await L.actor("s50-signup-phone", { mobile: true, context: { hasTouch: true, isMobile: true } });
    actors.push(sg);
    await L.goto(sg, "/sign-up?role=4", "form");
    await sg.page.evaluate(() => localStorage.clear());
    await L.goto(sg, "/sign-up?role=4", "form");
    await sg.page.fill("#full_name", "Calendar Check");
    await sg.page.fill("#company_name", "Calendar Haulage");
    await sg.page.fill("#email", `s50.cal.${tag}@e2e.example.com`);
    await L.typePhone(sg.page.locator("#phone"), "+263", `78${String(Date.now()).slice(-7)}`);
    await sg.page.fill("#password", "Passw0rd!");
    await sg.page.fill("#confirmPassword", "Passw0rd!");
    await sg.page.locator(".signup-step-next").click();
    await sg.page.locator('.signup-step[data-step="2"]').waitFor({ state: "visible", timeout: 15000 });
    const f = await L.businessDocFiles({ name: "Calendar Check", company: "Calendar Haulage" });
    // 30 Nov 2026: the tax row left sign-up — a passport owner ID has an expiry date
    await sg.page.locator('select[name="owner_id_kind"]').selectOption("passport");
    await sg.page.locator("#biz-owner_id").setInputFiles(f.owner_id);
    const taxDate = sg.page.locator('input[name="owner_id_expires"]');
    await taxDate.waitFor({ timeout: 15000 });
    L.check((await taxDate.getAttribute("type")) !== "date", "sign-up expiry is our calendar, not the phone's date wheel");
    await taxDate.click();
    L.check(await sg.page.locator(".react-datepicker__portal .log-datepicker").waitFor({ timeout: 5000 }).then(() => true).catch(() => false), "phone: calendar opens as a centred window");
    L.check(!(await sg.page.locator(".react-datepicker__portal .react-datepicker__day--selected").count()), "nothing pre-selected (no 'today' default)");
    await L.shot(sg, "s50-signup-calendar-phone");
    await sg.page.locator('.react-datepicker__portal .log-dp-quick__chip[data-months="24"]').click();
    L.check(/^\d{2}\/\d{2}\/\d{4}$/.test(await taxDate.inputValue()), "'+2 years' fills the passport expiry", await taxDate.inputValue());
    await sg.page.evaluate(() => localStorage.clear());

    F.pageChecks(actors);
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s50-crash").catch(() => {});
  }
  await L.done();
})();
