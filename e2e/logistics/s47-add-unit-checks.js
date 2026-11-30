/* Stage 47 — Add-unit checks, 27 Nov 2026 (client screenshots; 03 §3.17, 08 §27, app B42).
 *  1 Capacity is required for a truck (Logistic): the Add form refuses without it; the API says
 *    CAPACITY_REQUIRED; on the truck's page it can be changed, not cleared
 *  2 "Invite a new operator": the operator's email is checked BEFORE the unit is saved —
 *    bad format ("eqop2711"), an email already used by an operator / owner account, an invite
 *    already pending → error under the field, nothing saved. Before, the unit was saved and the
 *    invite failed ("The unit is saved, but: …")
 *  3 POST /logistics/sub-user/check-email answers each case; a good email saves unit + invite */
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
  const base = 778000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const assets = (ownerId) => d.collection("logistics_assets").countDocuments({ owner_id: OID(ownerId) });

  try {
    L.sec("47. Fixtures: an approved owner, one operator, one pending invite");
    const pOwner = { ...C.slot("owner", "s47", 0), name: "Farai Mutasa", company: "Mutasa Haulage", email: `s47.owner.${tag}@${C.DOMAIN}`, phone: num(1) };
    const opEmail = `s47.op.${tag}@${C.DOMAIN}`;
    const pendEmail = `s47.pending.${tag}@${C.DOMAIN}`;
    const newEmail = `s47.new.${tag}@${C.DOMAIN}`;
    await F.resetPeople([pOwner.email, opEmail]);
    await d.collection("logistics_invites").deleteMany({ email: { $in: [pendEmail, newEmail] } });
    const owner = await F.makeOwner(pOwner);
    await F.makeOperator(owner, { name: "Tendai Moyo", email: opEmail, cc: pOwner.cc, phone: num(2) });
    let r = await L.api("POST", "/logistics/sub-user", { token: owner.token, body: { full_name: "Rudo Banda", email: pendEmail, send_via: ["email"] } });
    L.check(r?.success !== false, "pending invite fixture", r?.message);

    L.sec("47a. API: POST /logistics/sub-user/check-email");
    const chk = (email) => L.api("POST", "/logistics/sub-user/check-email", { token: owner.token, body: { email, send_via: ["email"] } }).then((x) => x?.data);
    let c = await chk("eqop2711");
    L.check(c?.ok === false && c?.code === "EMAIL_INVALID" && /valid email/i.test(c?.message), "eqop2711 → EMAIL_INVALID", c);
    c = await chk(opEmail);
    L.check(c?.ok === false && c?.code === "EMAIL_IN_USE" && /operator account/.test(c?.message), "operator's email → EMAIL_IN_USE", c);
    c = await chk(pOwner.email.toUpperCase());
    L.check(c?.ok === false && c?.code === "EMAIL_IN_USE" && /fleet owner/.test(c?.message), "owner's email (any case) → EMAIL_IN_USE", c);
    c = await chk(pendEmail);
    L.check(c?.ok === false && c?.code === "INVITE_PENDING", "pending invite → INVITE_PENDING", c);
    c = await chk(newEmail);
    L.check(c?.ok === true, "free email → ok", c);
    r = await L.api("POST", "/logistics/sub-user", { token: owner.token, body: { full_name: "X", email: opEmail, send_via: ["email"] } });
    L.check(r?.success === false && r?.data?.code === "EMAIL_IN_USE", "POST /sub-user uses the same rule (EMAIL_IN_USE)", r?.data);

    L.sec("47b. API: capacity required for a truck");
    const truck = C.unit("truck", 470);
    const docInfo = { owner: owner.company, holder: owner.name, plate: truck.plate, make: truck.make, model: truck.model, year: truck.year, kind: "vehicle", expires: DOCS.addMonths(6) };
    const regoFile = await L.docFile("rego", docInfo);
    const photos = (await L.photoFixtures(truck)).map((f) => ["photos", f]);
    r = await L.apiForm("POST", "/logistics/asset", {
      token: owner.token,
      body: { kind: "vehicle", name: "No capacity", registration: `NC${base % 100000}`, document_types: ["rego"], document_expires: [L.docExpiryYmd(6)] },
      files: [...photos, ["documents", regoFile]],
    });
    L.check(r?.success === false && r?.data?.code === "CAPACITY_REQUIRED" && r?.data?.field === "capacity_value", "truck without capacity → CAPACITY_REQUIRED", r?.data);
    r = await L.apiForm("POST", "/logistics/asset", {
      token: owner.token,
      body: { kind: "vehicle", name: "Zero capacity", registration: `NZ${base % 100000}`, capacity_value: "0", document_types: ["rego"], document_expires: [L.docExpiryYmd(6)] },
      files: [...photos, ["documents", regoFile]],
    });
    L.check(r?.data?.code === "CAPACITY_REQUIRED", "capacity 0 → CAPACITY_REQUIRED", r?.data);
    L.check((await assets(owner._id)) === 0, "nothing saved");

    L.sec("47c. Add form: Capacity * required");
    const o = await L.actor("s47-owner");
    actors.push(o);
    await L.seedAuth(o, { token: owner.token, user: { _id: owner._id, role: 4 } });
    await L.goto(o, "/logistics/owner/fleet/add", "form.log-fleet-form");
    const p = o.page;
    const form = p.locator("form.log-fleet-form");
    L.check(/Capacity\s*\*/.test(await form.locator('[data-field="capacity_value"] .log-fl').innerText()), "Capacity label marked *");
    await p.fill('input[placeholder="Truck 1"]', truck.name);
    await p.fill('input[placeholder="e.g. AEB 1234"]', truck.plate);
    await p.fill('input[placeholder="Isuzu"]', truck.make);
    await p.locator(".log-location-btn").first().click();
    await p.waitForSelector(".simba-book-loc-modal", { timeout: 10000 });
    await p.waitForTimeout(3000);
    await p.locator(".simba-book-loc-modal .btn-primary").click();
    await p.waitForTimeout(500);
    const rego = L.docRow(p, "Road licence").first();
    await rego.locator('input[type="file"]').setInputFiles(regoFile);
    await L.pickDate(p, rego.locator(".log-doc-row__expiry input"), 6);
    await L.addUnitPhotos(p, "form.log-fleet-form", truck.photos);
    await L.chooseOperatedBy(p, "invite");
    await p.fill('[data-testid="unit-op-name"]', "Tatenda Chikore");
    await form.locator('button[type="submit"]').click();
    L.check(await L.waitText(o, /Capacity is required for a truck/), "save without capacity refused (toast)");
    L.check((await assets(owner._id)) === 0, "no truck saved");
    await p.locator('[data-testid="unit-capacity"]').fill("15");

    L.sec("47d. Operator email checked before saving — the client's 'eqop2711'");
    const email = p.locator('[data-testid="unit-op-email"]');
    const err = p.locator('[data-testid="unit-op-email-error"]');
    await email.fill("eqop2711");
    await email.blur();
    L.check(await err.waitFor({ timeout: 8000 }).then(() => true).catch(() => false), "error under the field when leaving it");
    L.check(/valid email address/i.test(await err.innerText().catch(() => "")), "'Enter a valid email address'", await err.innerText().catch(() => ""));
    await L.shot(o, "s47-email-format");
    await form.locator('button[type="submit"]').click();
    await p.waitForTimeout(2500);
    L.check((await assets(owner._id)) === 0, "Save with a bad email: unit NOT saved");
    L.check(!/The unit is saved, but/.test(await L.bodyText(o)), "no 'The unit is saved, but…' message");
    L.check(/\/fleet\/add/.test(p.url()), "form stays open");

    for (const [value, re, label] of [
      [opEmail, /already belongs to an operator account/, "operator's email"],
      [pOwner.email, /fleet owner account/, "owner's own email"],
      [pendEmail, /already pending/, "email with a pending invite"],
    ]) {
      await email.fill(value);
      await email.blur();
      await err.waitFor({ timeout: 8000 }).catch(() => {});
      L.check(re.test(await err.innerText().catch(() => "")), `${label}: shown under the field`, await err.innerText().catch(() => ""));
      await form.locator('button[type="submit"]').click();
      await p.waitForTimeout(2500);
      L.check((await assets(owner._id)) === 0, `${label}: Save refused, unit NOT saved`);
    }
    await L.shot(o, "s47-email-in-use");
    await email.fill("");
    await email.type(newEmail);
    L.check(!(await err.count()), "typing clears the error");
    await email.blur();
    await p.waitForTimeout(1500);
    L.check(!(await err.count()), "free email: no error");
    await form.locator('button[type="submit"]').click();
    L.check(await L.waitText(o, /Vehicle added/, 20000), "Vehicle added");
    await p.waitForTimeout(1500);
    const saved = await d.collection("logistics_assets").findOne({ owner_id: OID(owner._id), registration: truck.plate });
    L.check(saved?.capacity?.value === 15, "truck saved with capacity 15 t", saved?.capacity);
    const inv = await d.collection("logistics_invites").findOne({ email: newEmail });
    L.check(!!inv && (inv.asset_ids || []).map(String).includes(String(saved?._id)), "invite saved with the truck", inv?.asset_ids);

    L.sec("47e. Truck page: capacity can be changed, not cleared");
    r = await L.apiForm("PATCH", `/logistics/asset/${saved._id}`, { token: owner.token, body: { capacity_value: "" } });
    L.check(r?.success === false && r?.data?.code === "CAPACITY_REQUIRED", "PATCH capacity '' → CAPACITY_REQUIRED", r?.data);
    r = await L.apiForm("PATCH", `/logistics/asset/${saved._id}`, { token: owner.token, body: { capacity_value: "12" } });
    L.check(r?.success !== false && (await d.collection("logistics_assets").findOne({ _id: saved._id }))?.capacity?.value === 12, "PATCH capacity 12 → saved", r?.message);
    r = await L.apiForm("PATCH", `/logistics/asset/${saved._id}`, { token: owner.token, body: { name: `${truck.name} 2` } });
    L.check(r?.success !== false, "PATCH without capacity_value still works", r?.message);
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s47-crash").catch(() => {});
  }
  F.pageChecks(actors);
  await L.done();
})();
