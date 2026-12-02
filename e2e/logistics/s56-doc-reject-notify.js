/* Stage 56 — client report 2 Dec 2026: when Simba Tasker rejects a provider's document, the
 * provider only saw it on the dashboard; no email and no WhatsApp went out.
 * Now every rejection reaches the provider in-app + by email + on WhatsApp:
 *  - unit paper (ZINARA), operator licence (owner + operator), company document, unit photo
 *  - email names the document, the reason and links to the page to upload a new copy
 *  - WhatsApp on the doc_review template; while that template has no approved SID (live today)
 *    it goes on the approved doc_expiry template instead (status "rejected … Reason: …")
 *  - a verification sends no email
 * Restarts the :4099 test API by pid (E2E_NO_DOC_REVIEW_SID=1) and restores it.
 * Run with E2E_WEB=https://localhost:3000 and the test API on :4099. */
const fs = require("fs");
const path = require("path");
const { spawn, execSync } = require("child_process");
const L = require("./lib");
const F = require("./fleet-helpers");

const { OID } = F;

async function restartApi(noDocReview) {
  const pid = execSync(`ss -ltnp | grep ':4099' | grep -oP 'pid=\\K[0-9]+' | head -1 || true`).toString().trim();
  if (pid) process.kill(Number(pid), "SIGTERM");
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (!execSync(`ss -ltn | grep ':4099' || true`).toString().trim()) break;
  }
  const log = fs.openSync(path.join(__dirname, "test-api.log"), "a");
  const env = { ...process.env };
  if (noDocReview) env.E2E_NO_DOC_REVIEW_SID = "1";
  else delete env.E2E_NO_DOC_REVIEW_SID;
  spawn("bash", [path.join(__dirname, "start-test-api.sh")], { detached: true, stdio: ["ignore", log, log], env }).unref();
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const r = await fetch(`${L.API}/api/logistics/session`);
      if (r.status < 500) return true;
    } catch {
      /* not up yet */
    }
  }
  throw new Error("test API did not come back");
}

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "") + Date.now().toString(36).slice(-4);
  const d = await L.db();
  const actors = [];
  const base = 780000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const pOwner = { ...C.slot("owner", "s56", 0), name: "Chipo Mutasa", company: "Mutasa Freight", email: `s56.owner.${tag}@${C.DOMAIN}`, phone: num(1) };
  const opEmail = `s56.op.${tag}@${C.DOMAIN}`;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const mails = (since, to) => F.outbox(since).filter((m) => m.channel === "email" && String(m.to).toLowerCase() === to.toLowerCase());
  const was = (since, tail) => F.waTo(since, tail);
  const notices = (id, since) => d.collection(" notifications").find({ receiver_id: OID(id), type: "LOGISTICS_DOC_REVIEW", createdAt: { $gte: since } }).toArray();
  const settle = () => wait(1500);
  let restarted = false;

  try {
    L.sec("56. Fixtures: approved owner, truck with photos, operator with a licence");
    await F.resetPeople([pOwner.email, opEmail]);
    const owner = await F.makeOwner(pOwner);
    const unit = await F.makeUnit(owner, { name: "Volvo FH Willowvale", plate: `AGL${String(base).slice(-4)}`, make: "Volvo", model: "FH", year: 2019 });
    const op = await F.makeOperator(owner, { name: "Farai Dube", email: opEmail, cc: pOwner.cc, phone: num(2) }, { assets: [unit._id] });

    L.sec("56a. Unit ZINARA rejected → owner: in-app + email + WhatsApp (doc_review)");
    let t0 = new Date().toISOString();
    let since = new Date();
    await L.reviewDocs("asset", unit._id, { status: "rejected", only: ["rego"], reason: "Plate number doesn't match the unit" });
    await settle();
    let n = await notices(owner._id, since);
    L.check(n.some((x) => /rejected/i.test(x.title)), "in-app notice to the owner", n.map((x) => x.title));
    let m = mails(t0, pOwner.email);
    L.check(m.length === 1, "one email to the owner", m.map((x) => x.subject));
    L.check(m[0] && /document rejected/i.test(m[0].subject) && /Road licence \(ZINARA\)/.test(m[0].subject), "subject names the document", m[0]?.subject);
    L.check(m[0] && /Plate number doesn&#39;t match the unit|Plate number doesn't match the unit/.test(m[0].html), "email gives the reason");
    L.check(m[0] && new RegExp(`/logistics/owner/fleet/${unit._id}`).test(m[0].html) && /Upload a new copy/.test(m[0].html), "email links to the unit page");
    let w = was(t0, num(1));
    L.check(w.length === 1 && w[0].template === "doc_review", "WhatsApp to the owner on doc_review", w.map((x) => x.template));
    L.check(w[0] && w[0].variables["2"] === "rejected" && /Plate number doesn't match/.test(w[0].variables["3"]), "WhatsApp says rejected + reason", w[0]?.variables);
    L.check(was(t0, num(2)).length === 0 && mails(t0, opEmail).length === 0, "operator isn't messaged about the company's unit paper");

    L.sec("56b. Operator licence rejected → owner AND operator: email + WhatsApp");
    t0 = new Date().toISOString();
    since = new Date();
    await L.reviewDocs("operator", op._id, { status: "rejected", only: ["licence"], reason: "Photo is blurred" });
    await settle();
    L.check(mails(t0, pOwner.email).length === 1, "email to the owner");
    L.check(mails(t0, opEmail).length === 1, "email to the operator");
    L.check(was(t0, num(1)).length === 1 && was(t0, num(2)).length === 1, "WhatsApp to both", { owner: was(t0, num(1)).length, op: was(t0, num(2)).length });
    L.check((await notices(op._id, since)).length === 1, "in-app notice to the operator");

    L.sec("56c. A unit photo rejected → owner: email + WhatsApp");
    const photo = ((await d.collection("logistics_assets").findOne({ _id: OID(unit._id) }))?.photos || [])[0];
    t0 = new Date().toISOString();
    let r = await L.api("POST", "/admin/logistics/documents/review", {
      token: await L.adminToken(),
      body: { subject: "photo", asset_id: unit._id, url: photo, status: "rejected", reason: "Number plate not visible" },
    });
    L.check(r?.success !== false, "photo reject accepted", r?.message);
    await settle();
    m = mails(t0, pOwner.email);
    L.check(m.length === 1 && /photo/i.test(m[0].subject), "email about the photo", m.map((x) => x.subject));
    L.check(was(t0, num(1)).length === 1, "WhatsApp about the photo");

    L.sec("56d. A verification sends no email");
    t0 = new Date().toISOString();
    await L.verifyDocs("asset", unit._id, { only: ["rego"] });
    await settle();
    L.check(mails(t0, pOwner.email).length === 0, "no email on verify");
    w = was(t0, num(1));
    L.check(w.length === 1 && w[0].variables["2"] === "verified", "WhatsApp 'verified' as before", w.map((x) => x.variables?.["2"]));

    L.sec("56e. Company document rejected → owner: email + WhatsApp");
    t0 = new Date().toISOString();
    const biz = await L.reviewDocs("business", owner._id, { status: "rejected", reason: "ID copy has expired", only: null });
    L.check(biz.length >= 1, "a company document rejected", biz.map((x) => x?.message));
    await settle();
    L.check(mails(t0, pOwner.email).length >= 1, "email to the owner", mails(t0, pOwner.email).map((x) => x.subject));
    L.check(was(t0, num(1)).length >= 1, "WhatsApp to the owner");
    await L.verifyDocs("business", owner._id);

    L.sec("56f. Live today (no doc_review SID): rejection goes on the approved doc_expiry template");
    restarted = true;
    await restartApi(true);
    t0 = new Date().toISOString();
    await L.reviewDocs("asset", unit._id, { status: "rejected", only: ["rego"], reason: "Wrong vehicle" });
    await settle();
    w = was(t0, num(1));
    L.check(w.length === 1 && w[0].template === "doc_expiry", "WhatsApp on doc_expiry", w.map((x) => x.template));
    L.check(w[0] && /Road licence \(ZINARA\) for Volvo FH Willowvale/.test(w[0].variables["1"]), "names the document", w[0]?.variables?.["1"]);
    L.check(w[0] && /\d{2} \w{3} \d{4}|not set/.test(w[0].variables["2"]), "date filled", w[0]?.variables?.["2"]);
    L.check(w[0] && /rejected by Simba Tasker\. Reason: Wrong vehicle/.test(w[0].variables["3"]), "status: rejected + reason", w[0]?.variables?.["3"]);
    L.check(mails(t0, pOwner.email).length === 1, "email still sent");
    t0 = new Date().toISOString();
    await L.verifyDocs("asset", unit._id, { only: ["rego"] });
    await settle();
    L.check(was(t0, num(1)).length === 0 && mails(t0, pOwner.email).length === 0, "verify without doc_review: nothing outside the app (as before)");

    L.sec("56g. Owner sees the rejection on the unit page");
    await L.reviewDocs("asset", unit._id, { status: "rejected", only: ["rego"], reason: "Wrong vehicle" });
    const ow = await L.actor("s56-owner");
    actors.push(ow);
    await L.seedAuth(ow, { token: owner.token, user: { _id: owner._id, role: 4, owner_id: null } });
    await L.goto(ow, `/logistics/owner/fleet/${unit._id}`, ".log-doc-list");
    L.check(/Rejected/i.test(await L.bodyText(ow)) && /Wrong vehicle/.test(await L.bodyText(ow)), "unit page shows Rejected + reason");
    await L.shot(ow, "s56-owner-unit-rejected");
  } catch (e) {
    L.check(false, "stage crashed", e.stack);
    for (const x of actors) await L.shot(x, "s56-crash").catch(() => {});
  } finally {
    if (restarted) await restartApi(false).catch((e) => console.log("restore API:", e.message));
  }
  F.pageChecks(actors);
  await F.resetPeople([pOwner.email, opEmail]).catch(() => {});
  await L.done();
})();
