/* Stage 46 — unit papers gate going live, 24 Nov 2026 (v2.7.76, app B37, 03 §3.14, 08 §22).
 * (s43 covers the pending-ZINARA refusal + strip + "You can go live"; this stage covers the rest.)
 *  - operator unit picker: a not-ready unit stays pickable with the chip "Awaiting document check"
 *  - dashboard: assigned_assets[].unit_block (reason / message), null on a ready unit
 *  - owner Availability: a not-ready unit's status picker offers only Offline
 *  - expired ZINARA → UNIT_NOT_READY with DOCS_EXPIRED; rejected → DOC_REJECTED wording; owner gets owner wording
 *  - already live when the papers stop being in order → the 5-min sweep takes the operator offline and
 *    sends LOGISTICS_UNIT_NOT_READY "You went offline"; offline is always allowed
 *  - ZINARA keeps its expiry date: uploading it without a date is refused */
const L = require("./lib");
const F = require("./fleet-helpers");

const { OID } = F;

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "");
  const d = await L.db();
  const actors = [];
  const base = 777000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const authAs = async (name, who) => {
    const a = await L.actor(name);
    actors.push(a);
    await L.seedAuth(a, { token: who.token, user: { _id: who._id, role: 4, owner_id: who.owner_id || null } });
    return a;
  };
  const setRego = (unitId, patch) =>
    d.collection("logistics_assets").updateOne({ _id: OID(unitId), "documents.type": "rego" }, { $set: Object.fromEntries(Object.entries(patch).map(([k, v]) => [`documents.$.${k}`, v])) });

  try {
    L.sec("46. Fixtures: one ready truck, one waiting for its ZINARA check, one operator on both");
    const pOwner = { ...C.slot("owner", "s46", 0), name: "Munyaradzi Chari", company: "Chari Logistics", email: `s46.owner.${tag}@${C.DOMAIN}`, phone: num(1) };
    const opEmail = `s46.op.${tag}@${C.DOMAIN}`;
    await F.resetPeople([pOwner.email, opEmail]);
    const owner = await F.makeOwner(pOwner);
    const ready = await F.makeUnit(owner, { name: "Scania P410 Graniteside", plate: `AGG${String(base).slice(-4)}`, make: "Scania", model: "P410", year: 2017 });
    const pending = await F.makeUnit(owner, { name: "MAN TGS Workington", plate: `AGH${String(base).slice(-4)}`, make: "MAN", model: "TGS", year: 2016 }, { verify: false });
    const op = await F.makeOperator(owner, { name: "Nokuthula Sibanda", email: opEmail, cc: pOwner.cc, phone: num(2) }, { assets: [ready._id, pending._id] });
    op.owner_id = owner._id;

    L.sec("46a. Operator dashboard (GET /logistics/operator-dashboard) unit_block");
    const dashb = await L.api("GET", "/logistics/operator-dashboard", { token: op.token });
    const units = dashb?.data?.assigned_assets || [];
    const uReady = units.find((u) => String(u._id) === ready._id);
    const uPend = units.find((u) => String(u._id) === pending._id);
    L.check(uReady && uReady.unit_block === null, "ready truck: unit_block null", uReady?.unit_block);
    L.check(uPend?.unit_block?.reason === "DOC_PENDING_CHECK" && /waiting for Simba Tasker's check/.test(uPend.unit_block.message || ""), "pending truck: reason DOC_PENDING_CHECK + message", uPend?.unit_block);

    L.sec("46b. Operator unit picker: not-ready truck pickable with 'Awaiting document check'");
    const o = await authAs("s46-op", op);
    await L.goto(o, "/logistics/driver", ".log-unit-pick__btn");
    await o.page.locator(".log-unit-pick__btn").first().click();
    const chip = o.page.locator('[data-testid="unit-pick-not-ready"]').first();
    L.check(await chip.waitFor({ timeout: 8000 }).then(() => true).catch(() => false), "picker shows a chip on the pending truck");
    L.check(/Awaiting document check/.test(await chip.innerText().catch(() => "")), "chip reads 'Awaiting document check'", await chip.innerText().catch(() => ""));
    await L.shot(o, "s46-picker-chip");
    await o.page.keyboard.press("Escape").catch(() => {});

    L.sec("46c. Owner Availability: only Offline for the not-ready truck");
    const ow = await authAs("s46-owner", owner);
    await L.goto(ow, "/logistics/owner/availability", '[data-testid="unit-status-select"]');
    const row = ow.page.locator("tr").filter({ hasText: "MAN TGS Workington" }).first();
    const sel = row.locator('[data-testid="unit-status-select"]');
    const opts = await sel.locator("option:not([disabled])").allInnerTexts();
    L.check(opts.length <= 1 && (!opts.length || /Offline/.test(opts[0])), "only Offline can be chosen", opts);
    L.check(/Can't go live until this is fixed/i.test(await row.innerText()), "hint: 'Can't go live until this is fixed: …'");
    await L.shot(ow, "s46-availability-offline-only");

    L.sec("46d. Expired / rejected ZINARA on the ready truck");
    await setRego(ready._id, { expires: new Date(Date.now() - 3 * 864e5) });
    let r = await F.goLive(op, ready._id);
    L.check(r?.success === false && r?.data?.code === "UNIT_NOT_READY" && r?.data?.block?.reason === "DOCS_EXPIRED" && /expired/.test(r?.message || ""), "expired ZINARA → UNIT_NOT_READY / DOCS_EXPIRED", r?.data?.block || r?.message);
    L.check(/Ask your company to upload the renewed one/.test(r?.message || ""), "operator wording: ask the company", r?.message);
    await setRego(ready._id, { expires: new Date(Date.now() + 200 * 864e5), "review.status": "rejected" });
    r = await F.goLive(op, ready._id);
    L.check(r?.data?.block?.reason === "DOC_REJECTED" && /was rejected by Simba Tasker/.test(r?.message || ""), "rejected ZINARA → DOC_REJECTED wording", r?.message);
    await setRego(ready._id, { "review.status": "verified" });
    r = await F.goLive(op, ready._id);
    L.check(r?.success !== false, "back in order → live", r?.message);

    L.sec("46e. Already live, papers stop being in order → the 5-min sweep takes them offline");
    await setRego(ready._id, { "review.status": "pending" });
    const since = new Date();
    const out = F.backend(`const s=require("./src/utils/logistics/availabilityExpiry");return s.processNotReadyLive()`);
    L.check(!out?.crash, "sweep ran", out);
    const opU = await d.collection("users").findOne({ _id: OID(op._id) });
    L.check(opU?.logistics_availability?.state === "offline", "operator taken offline", opU?.logistics_availability?.state);
    const n = await d.collection(" notifications").find({ receiver_id: OID(op._id), type: "LOGISTICS_UNIT_NOT_READY", createdAt: { $gte: since } }).toArray();
    L.check(n.length === 1 && /You went offline/.test(n[0].title) && /went offline/.test(n[0].message), "'You went offline' notification", n.map((x) => `${x.title}: ${x.message}`));
    r = await F.goOffline(op);
    L.check(r?.success !== false, "going offline is always allowed", r?.message);

    L.sec("46f. ZINARA keeps its expiry date");
    const file = await L.docFile("rego", { owner: owner.company, plate: "AGX0001", kind: "vehicle" });
    r = await L.apiForm("PATCH", `/logistics/asset/${ready._id}`, { token: owner.token, body: { document_types: ["rego"], document_expires: [""] }, files: [["documents", file]] });
    L.check(r?.success === false && r?.data?.code === "DOC_EXPIRY_REQUIRED", "ZINARA without a date → DOC_EXPIRY_REQUIRED", r?.message);
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s46-crash").catch(() => {});
  }
  F.pageChecks(actors);
  await L.done();
})();
