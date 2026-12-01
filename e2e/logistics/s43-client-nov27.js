/* Stage 43 — client field test 27 Nov 2026.
 *  B  "Drag time before the unit is recognised as approved": verifying a unit's papers (one document or
 *     "Approve all") sends LOGISTICS_UNIT_READY to its operators + owner; the operator home and the owner
 *     unit page refresh on it (no reload), and the operator home re-checks every 30 s while blocked.
 *  A  Licence category: Ordinary (open-ended, no date) / Commercial (retest date required) on every
 *     licence path — operator setup (UI + API), owner's own licence, owner adding / editing an operator,
 *     driving-licence owner ID (verification page + sign-up API), old clients without a category,
 *     admin + owner payloads, "without expiry" counts. */
const L = require("./lib");
const F = require("./fleet-helpers");
const DOCS = require("./docs");

const { OID } = F;

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "");
  const d = await L.db();
  const actors = [];
  const base = 774000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const plate = (k) => `AGC${String(base + k).slice(-4)}`;
  const authAs = async (name, who) => {
    const a = await L.actor(name);
    actors.push(a);
    await L.seedAuth(a, { token: who.token, user: { _id: who._id, role: 4, owner_id: who.owner_id || null } });
    return a;
  };
  const notes = (userId, type, since) =>
    d.collection(" notifications").find({ receiver_id: OID(userId), type, createdAt: { $gte: since } }).toArray();
  const licFile = (holder, face = 1, months) =>
    L.docFile("licence", { holder, face: DOCS.face(face), kind: "vehicle", ...(months ? { expires: DOCS.addMonths(months) } : {}) });
  const licDoc = async (userId) =>
    ((await d.collection("users").findOne({ _id: OID(userId) }))?.logistics_documents || []).find((x) => x.type === "licence");
  // v2.7.82 (client item D): a change to a Verified copy waits beside it as a renewal (`replaces`)
  const licCopies = async (userId) => {
    const all = ((await d.collection("users").findOne({ _id: OID(userId) }))?.logistics_documents || []).filter((x) => x.type === "licence");
    return { current: all.find((x) => !x.replaces), renewal: all.find((x) => x.replaces), count: all.length };
  };
  const future = (m) => new Date(Date.now() + m * 30 * 864e5).toISOString().slice(0, 10);
  const past = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10);

  try {
    L.sec("43. Fixtures: approved owner, trucks waiting for the ZINARA check, operators");
    const pOwner = { ...C.slot("owner", "s43", 0), name: "Farai Moyo", company: "Moyo Haulage", email: `s43.owner.${tag}@${C.DOMAIN}`, phone: num(1) };
    const emails = ["op1", "op2", "op3", "op4", "op5"].map((k) => `s43.${k}.${tag}@${C.DOMAIN}`);
    await F.resetPeople([pOwner.email, ...emails]);
    const owner = await F.makeOwner(pOwner);
    const t1 = await F.makeUnit(owner, { name: "Hino 500 Ruwa", plate: plate(1), make: "Hino", model: "500", year: 2018 }, { verify: false });
    const t2 = await F.makeUnit(owner, { name: "Isuzu FTR Msasa", plate: plate(2), make: "Isuzu", model: "FTR", year: 2017 }, { verify: false });
    const t3 = await F.makeUnit(owner, { name: "UD Quon Belvedere", plate: plate(3), make: "UD", model: "Quon", year: 2019 }, { verify: false });
    const op1 = await F.makeOperator(owner, { name: "Tendai Ncube", email: emails[0], cc: pOwner.cc, phone: num(2) }, { assets: [t1._id] });
    const op2 = await F.makeOperator(owner, { name: "Blessing Dube", email: emails[1], cc: pOwner.cc, phone: num(3) }, { assets: [t2._id] });
    op1.owner_id = owner._id;
    op2.owner_id = owner._id;

    // ───────────── Part B ─────────────
    L.sec("43 B1. Unit waiting for its ZINARA check → operator can't go live; page shows why");
    let r = await F.goLive(op1, t1._id);
    L.check(r?.success === false && r?.data?.code === "UNIT_NOT_READY", "API: going live refused (UNIT_NOT_READY)", r?.data?.code || r?.message);
    const o1 = await authAs("s43-op1", op1);
    await L.goto(o1, "/logistics/driver");
    const strip = o1.page.locator('[data-testid="unit-not-ready-reason"]');
    L.check(await strip.waitFor({ timeout: 15000 }).then(() => true).catch(() => false), "operator home: 'can't go live yet' strip shown");

    L.sec("43 B2. Admin verifies the ZINARA → LOGISTICS_UNIT_READY to operator + owner; page clears without a reload");
    let since = new Date();
    await L.verifyDocs("asset", t1._id, { roadworthy: false, only: ["rego"] });
    const n1 = await notes(op1._id, "LOGISTICS_UNIT_READY", since);
    L.check(n1.length === 1 && String(n1[0].meta?.asset_id) === String(t1._id), "operator got 'You can go live'", n1.map((x) => x.title));
    const nOwner = await notes(owner._id, "LOGISTICS_UNIT_READY", since);
    L.check(nOwner.length === 1, "owner got it too", nOwner.length);
    L.check(/you can go live on it now/.test(n1[0]?.message || ""), "operator wording", n1[0]?.message);
    // The socket event (App.js) arrives as this window event; the page reloads on it
    const t0 = Date.now();
    await o1.page.evaluate(() => window.dispatchEvent(new CustomEvent("simba:logistics_notification", { detail: { type: "LOGISTICS_UNIT_READY" } })));
    const cleared = await strip.waitFor({ state: "detached", timeout: 8000 }).then(() => true).catch(() => false);
    L.check(cleared, `strip gone right after the notification (${((Date.now() - t0) / 1000).toFixed(1)} s, no reload)`);
    r = await F.goLive(op1, t1._id);
    L.check(r?.success !== false, "operator goes live now", r?.message);
    await F.goOffline(op1);
    await L.shot(o1, "s43-op1-ready");

    L.sec("43 B3. 'Approve all' for a unit → notification; operator page re-checks on its own within 30 s");
    const o2 = await authAs("s43-op2", op2);
    await L.goto(o2, "/logistics/driver");
    const strip2 = o2.page.locator('[data-testid="unit-not-ready-reason"]');
    L.check(await strip2.waitFor({ timeout: 15000 }).then(() => true).catch(() => false), "operator 2: strip shown");
    since = new Date();
    const adminTok = await L.adminToken();
    r = await L.api("POST", `/admin/logistics/owners/${owner._id}/approve-package`, { token: adminTok, body: { asset_id: t2._id } });
    L.check(r?.success !== false, "Approve all for the unit", r?.message);
    const n2 = await notes(op2._id, "LOGISTICS_UNIT_READY", since);
    L.check(n2.length === 1, "operator 2 got 'You can go live' from Approve all", n2.length);
    const t1b = Date.now();
    const cleared2 = await strip2.waitFor({ state: "detached", timeout: 45000 }).then(() => true).catch(() => false);
    L.check(cleared2, `no event, no reload: strip gone by the 30-s re-check (${((Date.now() - t1b) / 1000).toFixed(0)} s)`);

    L.sec("43 B4. Owner unit page: 'Use this unit myself' unlocks on the notification");
    await F.enableSelfOperator(owner);
    const ow = await authAs("s43-owner", owner);
    await L.goto(ow, `/logistics/owner/fleet/${t3._id}`);
    const blocked = ow.page.locator('[data-testid="use-unit-blocked"]');
    L.check(await blocked.waitFor({ timeout: 15000 }).then(() => true).catch(() => false), "owner: 'Can't go live — awaiting document check'");
    await L.verifyDocs("asset", t3._id, { roadworthy: false, only: ["rego"] });
    await ow.page.evaluate((id) => window.dispatchEvent(new CustomEvent("simba:logistics_notification", { detail: { type: "LOGISTICS_UNIT_READY", asset_id: id } })), t3._id);
    L.check(await blocked.waitFor({ state: "detached", timeout: 8000 }).then(() => true).catch(() => false), "owner: blocked line gone without a reload");
    since = new Date();
    await L.verifyDocs("asset", t3._id, { roadworthy: false, only: ["rego"] });
    L.check((await notes(owner._id, "LOGISTICS_UNIT_READY", since)).length === 0, "verifying again a unit that is already ready sends nothing");

    // ───────────── Part A ─────────────
    L.sec("43 A1. Operator's own licence (PATCH /me/documents): ordinary / commercial / old app");
    const op3 = await F.makeOperator(owner, { name: "Rufaro Zhou", email: emails[2], cc: pOwner.cc, phone: num(4) }, { licence: false, verify: false, assets: [t1._id] });
    const up = async (body, months) =>
      L.apiForm("PATCH", "/logistics/me/documents", { token: op3.token, body, files: [["doc_licence", await licFile("Rufaro Zhou", 2, months)]] });
    r = await up({ doc_licence_category: "commercial" });
    L.check(r?.success === false && r?.data?.code === "DOC_EXPIRY_REQUIRED" && /retest/.test(r?.message || ""), "commercial without a date → refused", r?.message);
    r = await up({ doc_licence_category: "commercial", doc_licence_expires: past });
    L.check(r?.success === false && r?.data?.code === "DOC_EXPIRY_INVALID", "commercial with a past date → refused", r?.message);
    r = await up({ doc_licence_category: "heavy" });
    L.check(r?.success === false && r?.data?.code === "LICENCE_CATEGORY_INVALID", "unknown licence type → LICENCE_CATEGORY_INVALID", r?.data?.code);
    r = await up({ doc_licence_category: "commercial", doc_licence_expires: future(10) }, 10);
    let lic = await licDoc(op3._id);
    L.check(r?.success !== false && lic?.licence_category === "commercial" && lic?.expires, "commercial with a future date → saved with its date", lic && { c: lic.licence_category, e: lic.expires });
    r = await up({ doc_licence_category: "ordinary", doc_licence_expires: future(10) });
    lic = await licDoc(op3._id);
    L.check(r?.success !== false && lic?.licence_category === "ordinary" && !lic?.expires, "ordinary → saved with no date (a sent date is dropped)", lic && { c: lic.licence_category, e: lic.expires });
    r = await up({});
    lic = await licDoc(op3._id);
    L.check(r?.success !== false && lic?.licence_category === "ordinary" && !lic?.expires, "old app: no type, no date → ordinary", lic && { c: lic.licence_category, e: lic.expires });
    r = await up({ doc_licence_expires: future(6) }, 6);
    lic = await licDoc(op3._id);
    L.check(r?.success !== false && lic?.licence_category === "commercial" && lic?.expires, "old app: a date and no type → commercial", lic && { c: lic.licence_category });
    r = await up({ doc_licence_category: "ordinary" });
    let me = await L.api("GET", "/logistics/me", { token: op3.token });
    const opLic = me?.data?.user?.operator_licence || me?.data?.operator_licence;
    L.check(opLic?.licence_category === "ordinary" && opLic?.expires === null, "/me operator_licence: ordinary, no expiry", opLic);

    L.sec("43 A2. Verified ordinary licence lets the operator go live; not counted as 'without expiry'");
    await L.verifyDocs("operator", op3._id);
    r = await F.goLive(op3, t1._id);
    L.check(r?.success !== false, "operator with a verified ordinary licence goes live", r?.message || r?.data?.code);
    await F.goOffline(op3);
    const subs = await L.api("GET", "/logistics/sub-users", { token: owner.token });
    const row3 = (subs?.data?.drivers || []).find((x) => String(x._id) === String(op3._id));
    L.check(row3 && !(row3.document_compliance?.missing_expiry || []).some((x) => x.type === "licence"), "owner's operator list: ordinary licence isn't 'no expiry set'", row3?.document_compliance?.missing_expiry);
    const adm = await L.api("GET", `/admin/logistics/owners/${owner._id}`, { token: adminTok });
    const admOp = (adm?.data?.operators || []).find((x) => String(x._id) === String(op3._id));
    const admLic = (admOp?.documents || []).find((x) => x.type === "licence");
    L.check(admLic?.licence_category === "ordinary", "admin owner profile: licence_category ordinary", admLic && { c: admLic.licence_category, e: admLic.expires });

    L.sec("43 A3. Owner adds / edits an operator (POST /sub-user, PATCH /sub-user/:id)");
    const f4 = await licFile("Chipo Banda", 3);
    r = await L.apiForm("POST", "/logistics/sub-user", {
      token: owner.token,
      body: { full_name: "Chipo Banda", email: emails[3], country_code: pOwner.cc, phone_number: num(5), pay_type: "fixed", pay_value: "20", document_types: ["licence"], document_expires: [""], document_licence_categories: ["ordinary"] },
      files: [["documents", f4]],
    });
    const inv = await d.collection("logistics_invites").findOne({ email: emails[3] }, { sort: { createdAt: -1 } });
    const invLic = (inv?.documents || []).find((x) => x.type === "licence");
    L.check(r?.success !== false && invLic?.licence_category === "ordinary" && !invLic?.expires, "invite with an ordinary licence, no date → saved", r?.message || invLic);
    r = await L.apiForm("POST", "/logistics/sub-user", {
      token: owner.token,
      body: { full_name: "Chipo Banda 2", email: `x.${emails[3]}`, country_code: pOwner.cc, phone_number: num(6), pay_type: "fixed", pay_value: "20", document_types: ["licence"], document_expires: [""], document_licence_categories: ["commercial"] },
      files: [["documents", await licFile("Chipo Banda", 3)]],
    });
    L.check(r?.success === false && r?.data?.code === "DOC_EXPIRY_REQUIRED", "invite with a commercial licence and no date → refused", r?.message);
    // Switch op3's licence on file: commercial without date refused, with date ok, back to ordinary drops it
    const patch = (upd) => L.apiForm("PATCH", `/logistics/sub-user/${op3._id}`, { token: owner.token, body: { document_expiry_updates: JSON.stringify([upd]) } });
    r = await patch({ type: "licence", licence_category: "commercial", expires: "" });
    L.check(r?.success === false && r?.data?.code === "DOC_EXPIRY_REQUIRED", "edit: switch to commercial without a date → refused", r?.message);
    r = await patch({ type: "licence", licence_category: "commercial", expires: future(4) });
    let lc = await licCopies(op3._id);
    L.check(
      r?.success !== false &&
        lc.renewal?.licence_category === "commercial" && lc.renewal?.expires && lc.renewal?.review?.status === "pending" &&
        lc.current?.licence_category === "ordinary" && lc.current?.review?.status === "verified",
      "edit: commercial + retest date waits for the check; the verified ordinary licence keeps counting",
      { cur: lc.current && [lc.current.licence_category, lc.current.review?.status], ren: lc.renewal && [lc.renewal.licence_category, lc.renewal.review?.status] }
    );
    r = await patch({ type: "licence", licence_category: "ordinary", expires: future(4) });
    lc = await licCopies(op3._id);
    L.check(r?.success !== false && lc.count === 1 && lc.current?.licence_category === "ordinary" && !lc.current?.expires, "edit: back to ordinary cancels the waiting change (no date)", { n: lc.count, c: lc.current?.licence_category, e: lc.current?.expires });

    L.sec("43 A4. Owner's own licence (POST /owner-operator/enable)");
    r = await L.apiForm("POST", "/logistics/owner-operator/enable", { token: owner.token, body: { doc_licence_category: "ordinary" }, files: [["doc_licence", await licFile(pOwner.name, 3)]] });
    {
      const oc = await licCopies(owner._id);
      // The owner already had a verified licence: the new ordinary one waits beside it
      const neu = oc.renewal || oc.current;
      L.check(r?.success !== false && neu?.licence_category === "ordinary" && !neu?.expires, "owner's ordinary licence saved without a date", r?.message || neu);
      me = await L.api("GET", "/logistics/me", { token: owner.token });
      const shown = me?.data?.owner_operator?.licence;
      L.check(
        oc.renewal ? shown?.status === "verified" : shown?.licence_category === "ordinary",
        oc.renewal ? "/me: the verified licence keeps the owner operating while the new one waits" : "/me owner_operator.licence.licence_category",
        shown
      );
    }
    r = await L.apiForm("POST", "/logistics/owner-operator/enable", { token: owner.token, body: { doc_licence_category: "commercial" }, files: [["doc_licence", await licFile(pOwner.name, 3)]] });
    L.check(r?.success === false && /retest/.test(r?.message || ""), "owner's commercial licence without a date → refused", r?.message);

    L.sec("43 A5. Driving-licence owner ID (POST /business-docs, register)");
    const bf = await L.businessDocFiles(pOwner);
    r = await L.apiForm("POST", "/logistics/business-docs", { token: owner.token, body: { owner_id_kind: "driving_licence", owner_id_licence_category: "ordinary" }, files: [["owner_id", bf.owner_id]] });
    let ownerU = await d.collection("users").findOne({ _id: OID(owner._id) });
    let dl = (ownerU.logistics_business_documents || []).find((x) => x.type === "owner_id" && x.id_kind === "driving_licence");
    L.check(r?.success !== false && dl?.licence_category === "ordinary" && !dl?.expires, "driving licence ID, ordinary, no date → saved", r?.message || dl);
    r = await L.apiForm("POST", "/logistics/business-docs", { token: owner.token, body: { owner_id_kind: "driving_licence", owner_id_licence_category: "commercial" }, files: [["owner_id", bf.owner_id]] });
    L.check(r?.success === false && /retest/.test(r?.message || ""), "driving licence ID, commercial, no date → refused", r?.message);
    r = await L.apiForm("POST", "/logistics/business-docs", { token: owner.token, body: { owner_id_kind: "passport" }, files: [["owner_id", bf.owner_id]] });
    L.check(r?.success === false && /expiry date is required/.test(r?.message || ""), "passport still needs its expiry", r?.message);
    const regEmail = `s43.reg.${tag}@${C.DOMAIN}`;
    await F.resetPeople([regEmail]);
    r = await L.apiForm("POST", "/logistics/auth/register", {
      body: { full_name: "Nyasha Gumbo", company_name: "Gumbo Transport", email: regEmail, country_code: pOwner.cc, phone_number: num(7), password: "Passw0rd!", role: 4, type: 1, business_docs: "1", logistics_owner_type: "individual", owner_id_kind: "driving_licence", owner_id_licence_category: "ordinary" },
      files: [["owner_id", bf.owner_id]],
    });
    const regU = await d.collection("users").findOne({ email: regEmail });
    dl = (regU?.logistics_business_documents || []).find((x) => x.type === "owner_id");
    L.check(r?.success !== false && dl?.licence_category === "ordinary" && !dl?.expires, "sign-up with an ordinary driving licence ID, no date → accepted", r?.message || dl);
    await F.resetPeople([regEmail]);

    L.sec("43 A6. Operator setup page: Ordinary by default, no date; Commercial shows the retest date");
    const op5 = await F.makeOperator(owner, { name: "Tatenda Mutasa", email: emails[4], cc: pOwner.cc, phone: num(8) }, { licence: false, verify: false });
    op5.owner_id = owner._id;
    const o5 = await authAs("s43-op5", op5);
    await L.goto(o5, "/logistics/driver/setup", '[data-testid="operator-setup"]');
    const root = o5.page.locator('[data-testid="operator-setup"]');
    const licRow = root.locator('[data-doc-anchor="licence"]').first();
    await licRow.locator('.log-doc-row__add input[type="file"]').setInputFiles(await licFile("Tatenda Mutasa", 4));
    const ordBtn = licRow.locator('[data-testid="licence-category"] [data-value="ordinary"]');
    L.check((await ordBtn.getAttribute("aria-checked")) === "true", "licence type: Ordinary chosen by default");
    L.check((await licRow.locator('[data-testid="licence-expiry"]').count()) === 0, "Ordinary: no date field");
    await L.pickLicenceCategory(licRow, "commercial");
    L.check(await licRow.locator('[data-testid="licence-expiry"]').isVisible(), "Commercial: 'Retest / expiry date' shown");
    L.check(/Retest \/ expiry date/i.test(await licRow.locator('[data-testid="licence-expiry"]').innerText()), "date labelled Retest / expiry date");
    await L.shot(o5, "s43-setup-commercial");
    await L.pickLicenceCategory(licRow, "ordinary");
    L.check((await licRow.locator('[data-testid="licence-expiry"]').count()) === 0, "back to Ordinary hides it");
    // selfie, then save (the licence file is already attached)
    const src = `data:image/jpeg;base64,${require("fs").readFileSync(DOCS.face(4)).toString("base64")}`;
    await o5.page.evaluate((s) => { window.__e2eFaceSrc = s; }, src);
    await root.locator('[data-testid="face-photo-take"]').first().click();
    await o5.page.locator('[data-testid="face-camera-capture"]:not([disabled])').click({ timeout: 15000 });
    await o5.page.locator('[data-testid="face-camera-use"]').click();
    await o5.page.locator('[data-testid="face-camera-use"]').waitFor({ state: "detached", timeout: 10000 });
    await root.locator('[data-testid="operator-setup-save"]').click();
    const left = await o5.page.waitForURL((u) => !/\/setup/.test(new URL(u).pathname), { timeout: 20000 }).then(() => true).catch(() => false);
    lic = await licDoc(op5._id);
    L.check(left && lic?.licence_category === "ordinary" && !lic?.expires, "saved without picking any date (ordinary licence)", lic && { c: lic.licence_category, e: lic.expires });

    L.sec("43 A7. Verification page: driving licence ID asks Ordinary / Commercial");
    await L.goto(ow, "/logistics/owner/verification", '.log-bizdoc[data-type="owner_id"]');
    const idRow = ow.page.locator('.log-bizdoc[data-type="owner_id"]');
    L.check(await idRow.locator('[data-testid="owner-id-licence-ordinary"]').isVisible().catch(() => false), "driving licence on file reads 'Ordinary · no expiry'");
    // Already on file (A5) → Replace opens the form for that kind
    const repl = idRow.locator('[data-testid="owner-id-replace-driving_licence"]');
    if (await repl.count()) await repl.click();
    else await idRow.locator(".log-bizdoc__kind").selectOption("driving_licence").catch(() => {});
    const hasCat = await idRow.locator('[data-testid="licence-category"]').isVisible().catch(() => false);
    L.check(hasCat, "driving licence: Ordinary / Commercial shown");
    L.check((await idRow.locator('input[name="owner_id_expires"]').count()) === 0, "Ordinary: no date field");
    await L.pickLicenceCategory(idRow, "commercial");
    L.check((await idRow.locator('input[name="owner_id_expires"]').count()) === 1, "Commercial: date field shown");
    L.check(/Retest \/ expiry date/i.test(await idRow.innerText()), "labelled Retest / expiry date");
    await L.shot(ow, "s43-verification-licence");
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s43-crash").catch(() => {});
  }
  F.pageChecks(actors);
  await L.done();
})();
