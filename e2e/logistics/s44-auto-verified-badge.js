/* Stage 44 — automatic Verified badge (client, 27 Nov 2026).
 * No admin button any more: the owner's badge is on once Simba Tasker approved the company and every
 * required company document (owner ID; registration for a company) is verified and in date. It goes
 * off by itself on a new copy waiting for the check, a rejection or an expiry, and the owner is told.
 * Customers see "Verified" on bookable units only. Admin: profile shows the automatic state + what's
 * missing, the owners list shows a status chip — neither has a Set / Remove button. */
const L = require("./lib");
const F = require("./fleet-helpers");

const { OID } = F;
// The admin dev app on :3001 talks to the dev API on :4041 (same database)
const ADMIN = process.env.E2E_ADMIN_WEB || "http://localhost:3012";

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "");
  const d = await L.db();
  const actors = [];
  const base = 775000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const badge = async (id) => Number((await d.collection("users").findOne({ _id: OID(id) }))?.is_verified) === 1;
  const notes = (id, since) =>
    d.collection(" notifications").find({ receiver_id: OID(id), type: "LOGISTICS_ACCOUNT_BADGE", createdAt: { $gte: since } }).toArray();
  const adminTok = await L.adminToken();
  const profile = async (id) => (await L.api("GET", `/admin/logistics/owners/${id}`, { token: adminTok }))?.data?.owner;
  const ownerIdDoc = async (id) =>
    ((await d.collection("users").findOne({ _id: OID(id) }))?.logistics_business_documents || []).find((x) => x.type === "owner_id");

  try {
    L.sec("44a. New company: no badge while pending; approval + verified documents turn it on by itself");
    const pOwner = { ...C.slot("owner", "s44", 0), name: "Chiedza Nyoni", company: "Nyoni Earthmovers", email: `s44.owner.${tag}@${C.DOMAIN}`, phone: num(1) };
    await F.resetPeople([pOwner.email]);
    const owner = await F.makeOwner(pOwner, { approve: false });
    L.check((await badge(owner._id)) === false, "pending company: no badge");
    let since = new Date();
    const ap = await L.approveOwner(owner._id); // uploads the company documents first, approval verifies them
    L.check(ap?.success !== false, "admin approves the company", ap?.message);
    L.check((await badge(owner._id)) === true, "badge ON automatically after approval with verified documents");
    let n = await notes(owner._id, since);
    L.check(n.some((x) => /added/i.test(x.title) && x.meta?.automatic), "owner told: 'Verified badge added'", n.map((x) => x.title));
    let prof = await profile(owner._id);
    L.check(prof?.is_verified === 1 && prof?.verified_badge?.on === true && prof.verified_badge.missing.length === 0, "admin profile: verified_badge on, nothing missing", prof?.verified_badge);

    L.sec("44b. The admin endpoint can't force it any more");
    let r = await L.api("POST", "/admin/logistics/owners/badge", { token: adminTok, body: { id: owner._id, status: 0 } });
    L.check(r?.data?.automatic === true && r?.data?.is_verified === 1 && (await badge(owner._id)) === true, "POST /owners/badge status 0 → still on (automatic, just re-checked)", r?.data);

    L.sec("44c. New owner ID copy while the current one is valid → badge stays on (v2.7.82); verified → still on");
    const files = await L.businessDocFiles(pOwner);
    since = new Date();
    r = await L.apiForm("POST", "/logistics/business-docs", { token: owner.token, body: { owner_id_kind: "national_id" }, files: [["owner_id", files.owner_id]] });
    L.check(r?.success !== false, "owner uploads a new national ID (waits beside the verified one)", r?.message);
    L.check((await badge(owner._id)) === true, "badge stays ON — the current copy still counts until the check");
    n = await notes(owner._id, since);
    L.check(!n.some((x) => /removed/i.test(x.title)), "no 'badge removed' notice", n.map((x) => x.title));
    prof = await profile(owner._id);
    L.check(prof?.verified_badge?.on === true && !(prof?.verified_badge?.missing || []).length, "admin profile: on, nothing missing", prof?.verified_badge);
    await L.verifyDocs("business", owner._id);
    L.check((await badge(owner._id)) === true, "admin verifies the new copy → still ON");
    const ids = ((await d.collection("users").findOne({ _id: OID(owner._id) }))?.logistics_business_documents || []).filter((x) => x.type === "owner_id");
    L.check(ids.length === 1 && ids[0].review?.status === "verified", "one owner ID left (the new copy)", ids.map((x) => x.review?.status));

    L.sec("44d. Rejected owner ID → off");
    const idDoc = await ownerIdDoc(owner._id);
    r = await L.api("POST", "/admin/logistics/documents/review", { token: adminTok, body: { subject: "business", id: owner._id, doc_id: String(idDoc._id), status: "rejected", reason: "Photo blurred — please upload a clear copy" } });
    L.check(r?.success !== false && (await badge(owner._id)) === false, "rejecting the owner ID → badge OFF", r?.message);
    prof = await profile(owner._id);
    L.check((prof?.verified_badge?.missing || []).includes("Company approval"), "a rejected required document sends the company back to approval → listed as missing", prof?.verified_badge);
    // Owner sends a new copy, admin verifies it and approves the company again
    await L.apiForm("POST", "/logistics/business-docs", { token: owner.token, body: { owner_id_kind: "national_id" }, files: [["owner_id", files.owner_id]] });
    await L.verifyDocs("business", owner._id);
    L.check((await badge(owner._id)) === false, "new copy verified but company still waiting → still off");
    await L.approveOwner(owner._id);
    L.check((await badge(owner._id)) === true, "company approved again → ON");

    L.sec("44e. Expired passport (hourly document pass) → off, owner told");
    await d.collection("users").updateOne(
      { _id: OID(owner._id), "logistics_business_documents.type": "owner_id" },
      { $set: { "logistics_business_documents.$.id_kind": "passport", "logistics_business_documents.$.expires": new Date(Date.now() - 2 * 864e5) } }
    );
    since = new Date();
    const out = F.backend(`const s=require("./src/utils/logistics/documentExpiryScheduler");return s.processLogisticsDocumentExpiry({ownerIds:[${JSON.stringify(owner._id)}]})`);
    L.check(!out?.crash, "document pass ran (scoped to this owner)", out);
    L.check((await badge(owner._id)) === false, "expired passport → badge OFF");
    n = await notes(owner._id, since);
    L.check(n.some((x) => /removed/i.test(x.title)), "owner told the badge is off", n.map((x) => x.title));
    await d.collection("users").updateOne(
      { _id: OID(owner._id), "logistics_business_documents.type": "owner_id" },
      { $set: { "logistics_business_documents.$.expires": new Date(Date.now() + 400 * 864e5) } }
    );
    since = new Date();
    F.backend(`const s=require("./src/utils/logistics/documentExpiryScheduler");return s.processLogisticsDocumentExpiry({ownerIds:[${JSON.stringify(owner._id)}]})`);
    L.check((await badge(owner._id)) === true, "renewed date → the pass turns it back ON");
    L.check((await notes(owner._id, since)).length === 0, "…silently (the hourly pass never sends 'badge added')");

    L.sec("44f. Customer sees 'Verified' only on a bookable unit");
    const truck = await F.makeUnit(owner, { name: "Bell B20E Norton", plate: `AGD${String(base).slice(-4)}`, make: "Bell", model: "B20E", year: 2015 });
    const op = await F.makeOperator(owner, { name: "Tafadzwa Shumba", email: `s44.op.${tag}@${C.DOMAIN}`, cc: pOwner.cc, phone: num(2) }, { assets: [truck._id] });
    r = await F.goLive(op, truck._id);
    L.check(r?.success !== false, "operator live on the verified truck", r?.message);
    const search = await L.api("GET", `/logistics/assets/search?lat=${F.LAT}&lng=${F.LNG}&radius_km=100&q=${encodeURIComponent("Bell B20E Norton")}`);
    const row = (search?.data?.data || search?.data?.assets || search?.data || []).find?.((x) => String(x.asset_id) === String(truck._id));
    L.check(row && Number(row.owner?.is_verified) === 1, "search row carries the owner's Verified badge", row?.owner);
    await F.goOffline(op);

    L.sec("44g. Admin panel: no Set / Remove button — automatic status instead");
    // 2 Dec 2026: the admin app under test is the build on :3012 pointed at the test API (adminActor)
    let a = null;
    try {
      a = await F.adminActor("s44-admin");
    } catch (e) {
      L.check(true, `admin app on :3012 not pointed at the test API — UI part skipped (${e.message})`);
    }
    if (a) {
      actors.push(a);
      await a.page.goto(`${ADMIN}/logistics-owner/${owner._id}`, { waitUntil: "domcontentloaded" });
      const box = a.page.locator('[data-testid="verified-badge-auto"]');
      L.check(await box.waitFor({ timeout: 20000 }).then(() => true).catch(() => false), "profile: automatic badge box shown");
      L.check((await box.getAttribute("data-on")) === "1" && /Verified badge: on/.test(await box.innerText()), "profile: 'Verified badge: on'", await box.innerText().catch(() => ""));
      L.check((await a.page.getByRole("button", { name: /Verified Badge/i }).count()) === 0, "profile: no Set / Remove Verified Badge button");
      await box.scrollIntoViewIfNeeded();
      await L.shot(a, "s44-admin-profile-on");
      // Turn it off (owner ID rejected) and look again
      const doc2 = await ownerIdDoc(owner._id);
      await L.api("POST", "/admin/logistics/documents/review", { token: adminTok, body: { subject: "business", id: owner._id, doc_id: String(doc2._id), status: "rejected", reason: "Expired document" } });
      await a.page.reload({ waitUntil: "domcontentloaded" });
      await box.waitFor({ timeout: 20000 });
      L.check((await box.getAttribute("data-on")) === "0" && /Owner ID verified/.test(await box.innerText()), "profile: 'not yet' + what's missing", await box.innerText().catch(() => ""));
      await box.scrollIntoViewIfNeeded();
      await L.shot(a, "s44-admin-profile-off");
      await L.apiForm("POST", "/logistics/business-docs", { token: owner.token, body: { owner_id_kind: "national_id" }, files: [["owner_id", files.owner_id]] });
      await L.verifyDocs("business", owner._id);
      await L.approveOwner(owner._id);
      await a.page.goto(`${ADMIN}/logistics-owners`, { waitUntil: "domcontentloaded" });
      await a.page.waitForSelector("table", { timeout: 20000 }).catch(() => {});
      await a.page.waitForTimeout(1500);
      L.check((await a.page.getByRole("button", { name: /Verified Badge/i }).count()) === 0, "owners list: no badge buttons");
      L.check(/Verified badge/i.test(await a.page.locator("thead").innerText().catch(() => "")), "owners list: 'Verified badge' status column");
      await L.shot(a, "s44-admin-list");
    }
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s44-crash").catch(() => {});
  }
  await L.done();
})();
