/* Stage 58 — admin Logistics document-check bell (client request, 2 Dec 2026).
 *  - bell in the admin (Logistics module): badge = waiting uploads since the admin last opened it
 *  - click → centred popup "Documents to check": newest first, paginated, label + unit/operator +
 *    owner + "Renewal uploaded" / "New upload" + expiry + status; Still waiting / All uploads
 *  - opening it clears the badge; "Open & check" lands on the owner page at the right tab / box
 *  - after verifying there, the row leaves "Still waiting" and shows Verified under "All uploads"
 * Needs the admin build on :3012 pointed at the test API :4099 (see fleet-helpers adminActor). */
const L = require("./lib");
const F = require("./fleet-helpers");

const { OID } = F;
const DAY = 864e5;
const ymd = (d) => new Date(d).toISOString().slice(0, 10);

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "") + Date.now().toString(36).slice(-4);
  const d = await L.db();
  const actors = [];
  const base = 783000000 + (Date.now() % 900000) * 3;
  const pOwner = { ...C.slot("owner", "s58", 0), name: "Rumbidzai Chari", company: "Chari Bulk Haulage", email: `s58.owner.${tag}@${C.DOMAIN}`, phone: String(base + 1) };
  const opEmail = `s58.op.${tag}@${C.DOMAIN}`;
  const at = await L.adminToken();
  const adminId = JSON.parse(Buffer.from(at.split(".")[1], "base64").toString())._id || JSON.parse(Buffer.from(at.split(".")[1], "base64").toString()).id;
  const api = (path, opts = {}) => L.api(opts.method || "GET", path, { token: at, ...opts });

  try {
    L.sec("58. Fixtures: approved owner, truck + operator all verified; admin has looked at the bell");
    await F.resetPeople([pOwner.email, opEmail]);
    const owner = await F.makeOwner(pOwner);
    const unit = await F.makeUnit(owner, { name: "Scania R500 Workington", plate: `AGN${String(base).slice(-4)}`, make: "Scania", model: "R500", year: 2020 });
    const op = await F.makeOperator(owner, { name: "Tinashe Mpofu", email: opEmail, cc: pOwner.cc, phone: String(base + 2) }, { assets: [unit._id] });
    let r = await api("/admin/logistics/doc-alerts/seen", { method: "POST" });
    L.check(r?.success !== false, "seen endpoint works", r?.message);
    let c = await api("/admin/logistics/doc-alerts/count");
    L.check(c?.data?.unseen === 0, "nothing new right after 'seen'", c?.data);

    L.sec("58a. Owner uploads a ZINARA renewal, then an operator licence renewal → 2 new");
    await new Promise((res) => setTimeout(res, 1100));
    const zin = await L.docFile("rego", { owner: owner.company, plate: unit.plate, kind: "vehicle", expires: new Date(Date.now() + 700 * DAY) });
    r = await L.apiForm("PATCH", `/logistics/asset/${unit._id}`, { token: owner.token, body: { document_types: ["rego"], document_expires: [ymd(Date.now() + 700 * DAY)], document_names: ["zinara-renewal.pdf"] }, files: [["documents", zin]] });
    L.check(r?.success !== false, "ZINARA renewal uploaded", r?.message);
    await new Promise((res) => setTimeout(res, 1100));
    await L.giveOperatorLicence(owner.token, op._id, { holder: "Tinashe Mpofu", face: 2, months: 26, verify: false });
    c = await api("/admin/logistics/doc-alerts/count");
    L.check(c?.data?.unseen === 2, "count API: 2 new", c?.data);
    const list = await api("/admin/logistics/doc-alerts?only=waiting&page=1&limit=10");
    const top = (list?.data?.rows || []).slice(0, 2);
    L.check(top[0]?.kind === "operator" && top[0]?.doc_label === "Driving / plant licence" && top[0]?.subject_name === "Tinashe Mpofu", "newest first: operator licence", top[0]);
    L.check(top[1]?.kind === "asset" && /ZINARA/.test(top[1]?.doc_label) && top[1]?.subject_name.includes(unit.plate), "then the ZINARA renewal", top[1]);
    L.check(top.every((x) => x.is_renewal && x.source_text === "Renewal uploaded" && x.status_now === "waiting" && x.is_new), "both: Renewal uploaded · waiting · new");
    L.check(top.every((x) => x.owner?._id === owner._id && x.owner?.company_name === pOwner.company), "both name the owner");

    L.sec("58b. Admin UI: bell badge 2 → centred popup, rows newest first, badge clears");
    const admin = await F.adminActor("s58-admin");
    actors.push(admin);
    await admin.adminGoto("/logistics-owners", '[data-testid="doc-alerts-bell"]');
    const badge = admin.page.locator('[data-testid="doc-alerts-unseen"]');
    L.check((await badge.innerText().catch(() => "")) === "2", "bell badge shows 2", await badge.innerText().catch(() => "none"));
    await L.shot(admin, "s58-bell-badge");
    await admin.page.click('[data-testid="doc-alerts-bell"]');
    const modal = admin.page.locator(".log-doc-alerts-modal");
    await admin.page.waitForSelector('[data-testid="doc-alert-row"]', { timeout: 15000 });
    const box = await modal.boundingBox();
    const vp = admin.page.viewportSize();
    L.check(box && Math.abs(box.x + box.width / 2 - vp.width / 2) < 40, "popup is centred", box);
    const rows = admin.page.locator('[data-testid="doc-alert-row"]');
    const t0 = await rows.nth(0).innerText();
    const t1 = await rows.nth(1).innerText();
    L.check(/Driving \/ plant licence · Tinashe Mpofu/.test(t0) && /Renewal uploaded/.test(t0) && /Waiting for check/.test(t0) && /New/i.test(t0), "row 1: operator licence, renewal, waiting, NEW", t0.replace(/\s+/g, " "));
    L.check(/Road licence \(ZINARA\)/.test(t1) && t1.includes(pOwner.company), "row 2: ZINARA renewal + owner", t1.replace(/\s+/g, " "));
    L.check(/waiting · 2 new since you last looked/.test(await admin.page.locator('[data-testid="doc-alerts-summary"]').innerText()), "summary: N waiting · 2 new");
    await L.shot(admin, "s58-popup");
    await admin.page.waitForTimeout(800);
    L.check((await badge.count()) === 0, "badge cleared once the popup opened");
    const adminRow = await d.collection("admins").findOne({ _id: OID(adminId) });
    L.check(adminRow?.logistics_doc_alerts_seen_at && Date.now() - new Date(adminRow.logistics_doc_alerts_seen_at) < 60000, "DB: seen time saved for this admin");

    L.sec("58c. 'Open & check' on the ZINARA row → Equipment tab, renewal box in view; verify it there");
    await rows.nth(1).locator('[data-testid="doc-alert-open"]').click();
    await admin.page.waitForURL(new RegExp(`/logistics-owner/${owner._id}\\?focus=asset`), { timeout: 15000 });
    await admin.page.waitForTimeout(1500);
    const ubox = admin.page.locator(`[data-unit-id="${unit._id}"] .log-doc-box.has-renewal[data-doc-type=rego]`);
    L.check((await ubox.count()) === 1 && (await ubox.isVisible()), "Equipment tab open with the ZINARA renewal box visible");
    await L.shot(admin, "s58-landed-equipment");
    await ubox.locator('[data-testid="admin-doc-renewal"] .log-doc-verify').click();
    const confirmBtn = admin.page.locator(".modal.show .btn", { hasText: /^(Verify|Yes|Confirm)/ }).first();
    if (await confirmBtn.isVisible().catch(() => false)) await confirmBtn.click();
    await admin.page.waitForTimeout(2000);
    const regos = ((await d.collection("logistics_assets").findOne({ _id: OID(unit._id) }))?.documents || []).filter((x) => x.type === "rego");
    L.check(regos.length === 1 && regos[0].review?.status === "verified" && ymd(regos[0].expires) === ymd(Date.now() + 700 * DAY), "DB: renewal verified, it's the only ZINARA now", regos.map((x) => x.review?.status));

    L.sec("58d. Popup after the check: gone from 'Still waiting', Verified under 'All uploads'; pagination");
    await admin.page.click('[data-testid="doc-alerts-bell"]');
    await admin.page.waitForSelector('[data-testid="doc-alert-row"], .log-doc-alerts__empty', { timeout: 15000 });
    await admin.page.waitForTimeout(800);
    const waitingTxt = await admin.page.locator(".log-doc-alerts__list").innerText();
    L.check(!new RegExp(`Road licence \\(ZINARA\\) · Scania R500 Workington \\(${unit.plate}\\)`).test(waitingTxt), "ZINARA row left 'Still waiting'");
    await admin.page.click('[data-testid="doc-alerts-all"]');
    await admin.page.waitForTimeout(1500);
    const zrow = admin.page.locator('[data-testid="doc-alert-row"]', { hasText: unit.plate }).first();
    L.check(/Verified/.test(await zrow.innerText().catch(() => "")), "'All uploads': the ZINARA row shows Verified", await zrow.innerText().catch(() => ""));
    const pages = await admin.page.locator(".log-doc-alerts__pager li").count();
    L.check(pages > 2, "pagination shown (many uploads)", pages);
    await admin.page.locator(".log-doc-alerts__pager li.next a, .log-doc-alerts__pager a", { hasText: "next" }).first().click();
    await admin.page.waitForTimeout(1500);
    L.check((await admin.page.locator(".log-doc-alerts__pager li.selected").innerText().catch(() => "")) === "2", "page 2 opens");
    L.check((await admin.page.locator('[data-testid="doc-alert-row"]').count()) > 0, "page 2 has rows");
    await L.shot(admin, "s58-all-uploads-page2");

    L.sec("58d2. 'Open & check' fades the row (this admin), it no longer counts as new");
    await admin.page.click('[data-testid="doc-alerts-waiting"]');
    await admin.page.waitForTimeout(1500);
    const orow = admin.page.locator('[data-testid="doc-alert-row"]', { hasText: "Tinashe Mpofu" }).first();
    await orow.locator('[data-testid="doc-alert-open"]').click();
    await admin.page.waitForURL(/focus=operator/, { timeout: 15000 });
    await admin.page.waitForTimeout(1500);
    L.check((await admin.page.locator(`[data-operator-id="${op._id}"] .log-doc-box.has-renewal`).count()) === 1, "landed on the Operators tab at the operator's licence box");
    await admin.page.click('[data-testid="doc-alerts-bell"]');
    await admin.page.waitForSelector('[data-testid="doc-alert-row"]', { timeout: 15000 });
    await admin.page.waitForTimeout(800);
    const faded = admin.page.locator('[data-testid="doc-alert-row"].is-opened', { hasText: "Tinashe Mpofu" });
    L.check((await faded.count()) === 1, "operator row shows faded");
    L.check(/Opened/i.test(await faded.innerText().catch(() => "")) && /Open again/i.test(await faded.innerText().catch(() => "")), "…with 'Opened' and 'Open again'");
    await L.shot(admin, "s58-row-faded");
    await admin.page.keyboard.press("Escape");

    L.sec("58d3. Owner changes only the date of a verified paper → 'New expiry date (was …)' at the change time");
    await L.verifyDocs("operator", op._id, { only: ["licence"] });
    const cur = ((await d.collection("users").findOne({ _id: OID(op._id) }))?.logistics_documents || []).find((x) => x.type === "licence" && x.review?.status === "verified");
    const newYmd = ymd(Date.now() + 500 * DAY);
    const before = Date.now();
    r = await L.apiForm("PATCH", `/logistics/sub-user/${op._id}`, { token: owner.token, body: { document_expiry_updates: JSON.stringify([{ type: "licence", expires: newYmd, licence_category: "commercial" }]) } });
    L.check(r?.success !== false, "date change saved", r?.message);
    const audit = await d.collection("logistics_doc_audit").findOne({ subject_id: OID(op._id), source: "date_change" }, { sort: { at: -1 } });
    L.check(audit && new Date(audit.at).getTime() >= before - 2000, "history: date change recorded (was missing for operators)", audit?.at);
    const l2 = await api("/admin/logistics/doc-alerts?only=waiting&page=1&limit=10");
    const drow = (l2?.data?.rows || []).find((x) => x.subject_id === op._id);
    L.check(drow?.source_text === "New expiry date" && ymd(drow.expires) === newYmd && ymd(drow.prev_expires) === ymd(cur.expires), "row: New expiry date, new date + was-date", drow);
    L.check(drow && new Date(drow.at).getTime() >= before - 2000, "row time = when the date changed, not the old upload", drow?.at);
    L.check(drow?.is_new === true && drow?.opened === false, "a new change shows as NEW again (not faded)");

    L.sec("58e. Simba Tasker module: no bell");
    // adminActor seeds the Logistics module on every load, so switch with the sidebar toggle
    await admin.page.locator(".sidebar button, .sidebar a, .sidebar span", { hasText: /^Simba Tasker$/ }).first().click();
    await admin.page.waitForTimeout(2000);
    L.check((await admin.page.locator('[data-testid="doc-alerts-bell"]').count()) === 0, "bell hidden in the Simba Tasker module");
  } catch (e) {
    L.check(false, "stage crashed", e.stack);
    for (const x of actors) await L.shot(x, "s58-crash").catch(() => {});
  }
  F.pageChecks(actors);
  await F.resetPeople([pOwner.email, opEmail]).catch(() => {});
  await L.done();
})();
