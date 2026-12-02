/* Stage 55 — client report 2 Dec 2026: the admin rejected a live unit's ZINARA, but the unit
 * stayed "Available now" until the operator went offline himself.
 * Now the reject takes whoever is live on that unit offline at once (no 5-minute wait):
 *  - an operator live on the unit: the operator home shows "You're offline" (page reloaded: the suite blocks sockets)
 *  - an owner who operates the unit himself (the reported case): same
 *  - "You went offline" (LOGISTICS_UNIT_NOT_READY) notice; Available now can't be picked again
 *  - a unit still on a running job is not touched; a reject on another unit leaves live units alone
 * Run with E2E_WEB=https://localhost:3000 and the test API on :4099. */
const L = require("./lib");
const F = require("./fleet-helpers");

const { OID } = F;

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "") + Date.now().toString(36).slice(-4);
  const d = await L.db();
  const actors = [];
  const base = 779000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const authAs = async (name, who) => {
    const a = await L.actor(name);
    actors.push(a);
    await L.seedAuth(a, { token: who.token, user: { _id: who._id, role: 4, owner_id: who.owner_id || null } });
    return a;
  };
  const stateOf = async (id) => (await d.collection("users").findOne({ _id: OID(id) }))?.logistics_availability || {};
  const notices = (id, since) => d.collection(" notifications").find({ receiver_id: OID(id), type: "LOGISTICS_UNIT_NOT_READY", createdAt: { $gte: since } }).toArray();
  const heroText = (a) => a.page.locator("main").first().innerText().catch(() => "");
  // The suite blocks socket.io (lib.js), so the live refresh can't fire here: reload, then read.
  // In the real app the LOGISTICS_UNIT_NOT_READY / DOC_REVIEW socket notice reloads DriverHome.
  const flipsOffline = async (a, ms = 15000) => {
    await L.goto(a, "/logistics/driver", ".log-unit-pick__btn");
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (/You're offline/i.test(await heroText(a))) return true;
      await a.page.waitForTimeout(500);
    }
    return false;
  };
  const pOwner = { ...C.slot("owner", "s55", 0), name: "Tendai Moyo", company: "Moyo Haulage", email: `s55.owner.${tag}@${C.DOMAIN}`, phone: num(1) };
  const opEmail = `s55.op.${tag}@${C.DOMAIN}`;

  try {
    L.sec("55. Fixtures: approved owner who operates one truck himself, operator on a second, third truck on a job");
    await F.resetPeople([pOwner.email, opEmail]);
    const owner = await F.makeOwner(pOwner);
    await F.enableSelfOperator(owner);
    const own = await F.makeUnit(owner, { name: "Isuzu FVZ Southerton", plate: `AGJ${String(base).slice(-4)}`, make: "Isuzu", model: "FVZ", year: 2018 });
    const opUnit = await F.makeUnit(owner, { name: "Hino 500 Msasa", plate: `AGK${String(base).slice(-4)}`, make: "Hino", model: "500", year: 2017 });
    const op = await F.makeOperator(owner, { name: "Rufaro Ncube", email: opEmail, cc: pOwner.cc, phone: num(2) }, { assets: [opUnit._id] });
    op.owner_id = owner._id;

    L.sec("55a. Operator live on the Hino, home page open → admin rejects its ZINARA → Offline at once");
    let r = await F.goLive(op, opUnit._id);
    L.check(r?.success !== false, "operator goes Available now", r?.message);
    const o = await authAs("s55-op", op);
    await L.goto(o, "/logistics/driver", ".log-unit-pick__btn");
    L.check(/You're online/i.test(await heroText(o)), "page says 'You're online' before the reject");
    let since = new Date();
    const rej = await L.reviewDocs("asset", opUnit._id, { status: "rejected", only: ["rego"], reason: "Plate doesn't match" });
    L.check(rej.length === 1 && rej[0]?.success !== false, "admin reject accepted", rej.map((x) => x?.message));
    let av = await stateOf(op._id);
    L.check(av.state === "offline" && !av.active_asset_id, "DB: operator offline straight after the reject", av.state);
    L.check(await flipsOffline(o), "operator home shows 'You're offline'");
    L.check(/rejected by Simba Tasker/i.test(await heroText(o)), "red strip: ZINARA rejected");
    const opts = await o.page.locator("select").filter({ has: o.page.locator('option[value="offline"]') }).first().locator("option:not([disabled])").allInnerTexts().catch(() => []);
    L.check(opts.length === 1 && /Offline/.test(opts[0]), "only Offline can be picked", opts);
    await L.shot(o, "s55-operator-offline-after-reject");
    const n1 = await notices(op._id, since);
    L.check(n1.length === 1 && /You went offline/.test(n1[0].title), "'You went offline' notice", n1.map((x) => x.title));
    r = await F.goLive(op, opUnit._id);
    L.check(r?.success === false && r?.data?.code === "UNIT_NOT_READY", "going live again → UNIT_NOT_READY", r?.message);

    L.sec("55b. Owner operating the Isuzu himself (the reported case) → reject → Offline at once");
    r = await F.goLive(owner, own._id);
    L.check(r?.success !== false, "owner goes Available now on his truck", r?.message);
    const ow = await authAs("s55-owner", owner);
    await L.goto(ow, "/logistics/driver", ".log-unit-pick__btn");
    L.check(/You're online/i.test(await heroText(ow)), "page says 'You're online' before the reject");
    since = new Date();
    await L.reviewDocs("asset", own._id, { status: "rejected", only: ["rego"], reason: "Not readable" });
    av = await stateOf(owner._id);
    L.check(av.state === "offline" && !av.active_asset_id, "DB: owner offline straight after the reject", av.state);
    L.check(await flipsOffline(ow), "owner's operator home shows 'You're offline'");
    await L.shot(ow, "s55-owner-offline-after-reject");
    const n2 = await notices(owner._id, since);
    L.check(n2.length === 1, "owner gets one 'You went offline' notice", n2.map((x) => x.title));

    L.sec("55c. Reject on another unit leaves live units alone; a unit on a running job is not touched");
    await L.verifyDocs("asset", own._id, { only: ["rego"] });
    r = await F.goLive(owner, own._id);
    L.check(r?.success !== false, "Isuzu verified again → owner live", r?.message);
    await L.reviewDocs("asset", opUnit._id, { status: "rejected", only: ["roadworthy"], reason: "Old copy" });
    av = await stateOf(owner._id);
    L.check(av.state === "available_now", "owner still live after a reject on the Hino", av.state);
    // the Isuzu is on a running job: a reject must not stop the trip
    const jobId = new L.mongoose.Types.ObjectId();
    await d.collection("transport_jobs").insertOne({
      _id: jobId, requester_id: OID(owner._id), status: 4, job_type: "transport",
      assigned: { asset_id: OID(own._id), driver_id: OID(owner._id) }, createdAt: new Date(), updatedAt: new Date(),
    });
    await L.reviewDocs("asset", own._id, { status: "rejected", only: ["rego"], reason: "Expired copy" });
    av = await stateOf(owner._id);
    L.check(av.state === "available_now", "unit on a running job stays live (the trip can finish)", av.state);
    await d.collection("transport_jobs").deleteOne({ _id: jobId });
    r = await F.goOffline(owner);
    L.check(r?.success !== false, "going offline is always allowed", r?.message);
  } catch (e) {
    L.check(false, "stage crashed", e.stack);
    for (const x of actors) await L.shot(x, "s55-crash").catch(() => {});
  }
  F.pageChecks(actors);
  await F.resetPeople([pOwner.email, opEmail]).catch(() => {});
  await L.done();
})();
