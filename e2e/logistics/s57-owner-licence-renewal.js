/* Stage 57 — client case 2 Dec 2026: an owner-operator re-uploads his still-valid, Verified
 * driving licence on Availability → "Operating units yourself". The new copy waits beside the
 * current one (v2.7.82), but nobody could see it:
 *  - owner card showed "Verified" with the NEW date (old copy's status + new copy's date)
 *  - admin: "Items waiting 1" but "Documents to check 0"; the Owner-operator card showed only the
 *    old copy, so the renewal could only be approved blind with Approve All
 * Now: the owner sees the current copy with its own date + "New licence uploaded · waiting";
 * /me owner_operator.licence.renewal; admin owner detail returns `replaces` so the card shows a
 * "renewal" cell with Verify / Reject; reject keeps the current copy; verify replaces it.
 * Run with E2E_WEB=https://localhost:3000 and the test API on :4099. */
const L = require("./lib");
const F = require("./fleet-helpers");
const DOCS = require("./docs");

const { OID } = F;
const DAY = 864e5;
const ymd = (d) => new Date(d).toISOString().slice(0, 10);

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "") + Date.now().toString(36).slice(-4);
  const d = await L.db();
  const actors = [];
  const base = 781000000 + (Date.now() % 900000) * 3;
  const pOwner = { ...C.slot("owner", "s57", 0), name: "Tatenda Chikwanha", company: "Chikwanha Movers", email: `s57.owner.${tag}@${C.DOMAIN}`, phone: String(base + 1) };
  const extraEmails = [];
  const licences = async (id) => ((await d.collection("users").findOne({ _id: OID(id) }))?.logistics_documents || []).filter((x) => x.type === "licence");
  const me = async (o) => (await L.api("GET", "/logistics/me", { token: o.token }))?.data?.user?.owner_operator || (await L.api("GET", "/logistics/me", { token: o.token }))?.data?.owner_operator;
  const review = async (ownerId, docId, status, reason = "") =>
    L.api("POST", "/admin/logistics/documents/review", {
      token: await L.adminToken(),
      body: { subject: "operator", id: String(ownerId), doc_id: String(docId), status, ...(status === "rejected" ? { reason } : {}) },
    });

  try {
    L.sec("57. Fixtures: approved owner-operator, licence Verified (expires in ~10 months), one truck");
    await F.resetPeople([pOwner.email]);
    const owner = await F.makeOwner(pOwner);
    await F.enableSelfOperator(owner);
    const unit = await F.makeUnit(owner, { name: "Mercedes Actros Ardbennie", plate: `AGM${String(base).slice(-4)}`, make: "Mercedes", model: "Actros", year: 2018 });
    const [current] = await licences(owner._id);
    L.check(current?.review?.status === "verified", "current licence Verified", current?.review?.status);
    const oldYmd = ymd(current.expires);

    L.sec("57a. Owner re-uploads the licence on Availability (new date)");
    const o = await L.actor("s57-owner");
    actors.push(o);
    await L.seedAuth(o, { token: owner.token, user: { _id: owner._id, role: 4, owner_id: null } });
    await L.goto(o, "/logistics/owner/availability", '[data-testid="owner-operator-setup"]');
    const p = o.page;
    const setup = p.locator('[data-testid="owner-operator-setup"]').first();
    const licRow = L.docRow(p, "Driving / plant licence").first();
    await licRow.locator('input[type="file"]').setInputFiles(await L.docFile("licence", { holder: owner.name, face: DOCS.face(3), expires: DOCS.addMonths(30), kind: "vehicle" }));
    await L.pickLicenceCategory(licRow, "commercial");
    await L.pickDate(p, licRow.locator(".log-doc-row__expiry input"), 30);
    await setup.locator('[data-testid="owner-operator-save"]').click();
    L.check(await L.waitText(o, /Simba Tasker will check your documents/), "toast: Simba will check");
    await p.waitForTimeout(1500);
    let docs = await licences(owner._id);
    const renewal = docs.find((x) => x.replaces);
    L.check(docs.length === 2 && renewal && String(renewal.replaces) === String(current._id) && renewal.review?.status === "pending", "DB: renewal waits beside the Verified copy", docs.map((x) => x.review?.status));
    const newYmd = ymd(renewal.expires);
    L.check(newYmd !== oldYmd, "renewal has its own (new) date", { oldYmd, newYmd });

    L.sec("57b. Owner card: current copy with ITS date + 'New licence uploaded · waiting'");
    const dateVal = await licRow.locator(".log-doc-row__expiry input").inputValue().catch(() => "");
    const shown = await licRow.innerText();
    L.check(oldYmd.slice(0, 4) !== newYmd.slice(0, 4), "fixture: old and new copies end in different years", { oldYmd, newYmd });
    L.check(dateVal.includes(oldYmd.slice(0, 4)) && !dateVal.includes(newYmd.slice(0, 4)), "date field shows the current copy's date, not the renewal's", { dateVal, oldYmd });
    L.check(/Verified/i.test(shown), "current copy still Verified", shown.replace(/\s+/g, " ").slice(0, 160));
    const line = p.locator('[data-testid="owner-licence-renewal"]');
    L.check(await line.isVisible().catch(() => false), "renewal line shows");
    L.check((await licRow.locator('[data-testid="owner-licence-renewal"]').count()) === 1, "renewal line sits inside the licence box");
    L.check(/New licence uploaded · expires .* waiting for Simba Tasker's check/.test(await line.innerText().catch(() => "")), "line: new date + waiting", await line.innerText().catch(() => ""));
    await L.shot(o, "s57-owner-renewal-waiting");
    let op = await me(owner);
    L.check(op?.licence?.status === "verified" && op?.licence?.renewal?.status === "pending", "/me: licence verified + renewal pending", op?.licence);
    L.check(op?.can_operate === true, "owner can still operate on the current copy", op?.blocks);

    L.sec("57c. Admin owner detail: renewal returned with `replaces` (card shows it)");
    const det = await L.api("GET", `/admin/logistics/owners/${owner._id}`, { token: await L.adminToken() });
    const opDocs = det?.data?.owner?.operator_documents || [];
    const shaped = opDocs.find((x) => x.replaces);
    L.check(Boolean(shaped) && shaped.replaces === String(current._id) && shaped.review?.status === "pending", "operator_documents: renewal with replaces", opDocs.map((x) => ({ r: x.replaces, s: x.review?.status })));
    L.check(opDocs.filter((x) => !x.replaces).length === 1, "and the current copy without replaces");
    L.check((det?.data?.package?.items || []).length >= 1, "package lists it (Items waiting)", det?.data?.package?.items?.map((i) => i.label));

    L.sec("57c2. Admin page: each renewal sits INSIDE its current copy's box (owner card, operator, unit)");
    // operator with a Verified licence + a renewal; the truck gets a ZINARA renewal
    const opEmail = `s57.op.${tag}@${C.DOMAIN}`;
    extraEmails.push(opEmail);
    const opr = await F.makeOperator(owner, { name: "Kudzai Mhlanga", email: opEmail, cc: pOwner.cc, phone: String(base + 2) }, { assets: [unit._id] });
    await L.giveOperatorLicence(owner.token, opr._id, { holder: "Kudzai Mhlanga", face: 2, months: 26, verify: false });
    const opLic = ((await d.collection("users").findOne({ _id: OID(opr._id) }))?.logistics_documents || []).filter((x) => x.type === "licence");
    L.check(opLic.length === 2 && opLic.some((x) => x.replaces), "DB: operator licence renewal waits beside the Verified one", opLic.map((x) => x.review?.status));
    const zin = await L.docFile("rego", { owner: owner.company, plate: unit.plate, kind: "vehicle", expires: new Date(Date.now() + 700 * DAY) });
    const up = await L.apiForm("PATCH", `/logistics/asset/${unit._id}`, { token: owner.token, body: { document_types: ["rego"], document_expires: [ymd(Date.now() + 700 * DAY)], document_names: ["zinara-new.pdf"] }, files: [["documents", zin]] });
    L.check(up?.success !== false, "unit ZINARA renewal uploaded", up?.message);
    let admin = null;
    try {
      admin = await F.adminActor("s57-admin");
    } catch (e) {
      L.check(false, "admin app on :3012 pointed at the test API", e.message);
    }
    if (admin) {
      actors.push(admin);
      await admin.adminGoto(`/logistics-owner/${owner._id}`, '[data-testid="stricter-check"]');
      const lcell = admin.page.locator('[data-testid="stricter-check"] .log-stricter__cell.has-renewal');
      L.check((await lcell.count()) === 1, "owner card: licence cell holds the renewal");
      L.check(/Current copy/i.test(await lcell.innerText().catch(() => "")), "…labelled 'Current copy'");
      const inner = lcell.locator('[data-testid="admin-doc-renewal"]');
      L.check((await inner.count()) === 1 && /New copy — waiting for check/i.test(await inner.innerText()), "…with 'New copy — waiting for check' inside the same box");
      L.check((await inner.locator(".log-doc-verify").count()) === 1, "…and its own Verify button");
      L.check((await admin.page.locator('[data-testid="stricter-check"] .log-stricter__cell').count()) === 3, "no extra 4th card for the renewal");
      const count = await admin.page.locator(".log-ov-count", { hasText: "Documents to check" }).innerText().catch(() => "");
      L.check(/Documents to check\s*[1-9]/.test(count), "'Documents to check' counts it", count.replace(/\s+/g, " "));
      await L.shot(admin, "s57-admin-owner-card");

      await admin.page.locator(".over-view-btn button", { hasText: "Operators" }).click();
      await admin.page.waitForTimeout(1500);
      const obox = admin.page.locator(".log-doc-box.has-renewal[data-doc-type=licence]");
      L.check((await obox.count()) === 1, "Operators tab: licence box holds the renewal");
      L.check((await obox.locator('[data-testid="admin-doc-renewal"] .log-doc-verify').count()) === 1, "…with Verify inside the same box");
      await L.shot(admin, "s57-admin-operator-box");

      await admin.page.locator(".over-view-btn button", { hasText: "Equipment" }).click();
      await admin.page.waitForTimeout(1500);
      const ubox = admin.page.locator(".log-doc-box.has-renewal[data-doc-type=rego]");
      L.check((await ubox.count()) === 1, "Equipment tab: ZINARA box holds the renewal");
      L.check(/Verify: replaces the current copy/.test(await ubox.innerText().catch(() => "")), "…explains what Verify / Reject do");
      await L.shot(admin, "s57-admin-unit-box");
    }

    L.sec("57d. Admin rejects the renewal → current copy keeps working; owner sees why");
    let r = await review(owner._id, renewal._id, "rejected", "Retest date not readable");
    L.check(r?.success !== false, "reject accepted", r?.message);
    docs = await licences(owner._id);
    L.check(docs.some((x) => String(x._id) === String(current._id) && x.review?.status === "verified"), "current copy still Verified");
    op = await me(owner);
    L.check(op?.can_operate === true && op?.licence?.renewal?.status === "rejected", "/me: still can operate; renewal rejected", op?.licence?.renewal);
    await L.goto(o, "/logistics/owner/availability", '[data-testid="owner-operator-setup"]');
    const rej = p.locator('[data-testid="owner-licence-renewal"]');
    L.check(/rejected: Retest date not readable/.test(await rej.innerText().catch(() => "")), "owner card: 'Your new licence was rejected: reason'", await rej.innerText().catch(() => ""));
    await L.shot(o, "s57-owner-renewal-rejected");

    L.sec("57e. Upload again, admin verifies → one licence with the new date");
    const row2 = L.docRow(p, "Driving / plant licence").first();
    await row2.locator('input[type="file"]').setInputFiles(await L.docFile("licence", { holder: owner.name, face: DOCS.face(3), expires: DOCS.addMonths(30), kind: "vehicle" }));
    await L.pickLicenceCategory(row2, "commercial");
    await L.pickDate(p, row2.locator(".log-doc-row__expiry input"), 30);
    await p.locator('[data-testid="owner-operator-save"]').click();
    L.check(await L.waitText(o, /Simba Tasker will check your documents/), "saved again");
    await p.waitForTimeout(1500);
    docs = await licences(owner._id);
    const again = docs.find((x) => x.replaces && x.review?.status === "pending");
    L.check(Boolean(again), "new renewal waiting", docs.map((x) => x.review?.status));
    r = await review(owner._id, again._id, "verified");
    L.check(r?.success !== false, "verify accepted", r?.message);
    docs = await licences(owner._id);
    L.check(docs.length === 1 && String(docs[0]._id) === String(again._id) && !docs[0].replaces && docs[0].review?.status === "verified", "DB: one licence = the new copy, Verified", docs.map((x) => ({ id: String(x._id), s: x.review?.status, r: x.replaces })));
    await L.goto(o, "/logistics/owner/availability", '[data-testid="owner-operator-setup"]');
    L.check((await p.locator('[data-testid="owner-licence-renewal"]').count()) === 0, "owner card: no renewal line");
    const v = await L.docRow(p, "Driving / plant licence").first().locator(".log-doc-row__expiry input").inputValue().catch(() => "");
    L.check(v.includes(ymd(again.expires).slice(0, 4)) && !v.includes(oldYmd.slice(0, 4)), "date field shows the new copy's date", { v, want: ymd(again.expires) });
    await L.shot(o, "s57-owner-renewal-verified");
  } catch (e) {
    L.check(false, "stage crashed", e.stack);
    for (const x of actors) await L.shot(x, "s57-crash").catch(() => {});
  }
  F.pageChecks(actors);
  await F.resetPeople([pOwner.email, ...extraEmails]).catch(() => {});
  await L.done();
})();
