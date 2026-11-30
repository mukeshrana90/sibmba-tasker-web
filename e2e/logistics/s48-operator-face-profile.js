/* Stage 48 — operator face photo = profile photo, 27 Nov 2026 (03 §3.18, 08 §28, app B43).
 *  - operator home: the face card shows only while something is needed (missing / pending / rejected);
 *    once Simba Tasker verified it, it's gone from the dashboard
 *  - Edit profile (operator): the photo section IS the face photo — photo + check + "Update with a
 *    selfie" (live camera); no gallery picker (#upload-profile)
 *  - a selfie from Edit profile → Pending again, profile_image = the face photo, dashboard card back
 *  - POST /customer/createProfile with a profile_image file from an operator leaves the photo unchanged
 *  - owners keep their own profile picture picker (company picture) */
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
  const base = 779000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const user = (id) => d.collection("users").findOne({ _id: OID(id) });
  const card = (a) => a.page.locator('[data-testid="operator-face-card"]');

  try {
    L.sec("48. Fixtures: an owner and an operator with a verified face");
    const pOwner = { ...C.slot("owner", "s48", 0), name: "Chipo Mlambo", company: "Mlambo Movers", email: `s48.owner.${tag}@${C.DOMAIN}`, phone: num(1) };
    const opEmail = `s48.op.${tag}@${C.DOMAIN}`;
    await F.resetPeople([pOwner.email, opEmail]);
    const owner = await F.makeOwner(pOwner);
    const op = await F.makeOperator(owner, { name: "Blessing Ncube", email: opEmail, cc: pOwner.cc, phone: num(2) });
    let u = await user(op._id);
    L.check(u?.logistics_face_review?.status === "verified", "operator's face verified", u?.logistics_face_review?.status);

    L.sec("48a. Dashboard: verified face → no face card");
    const o = await L.actor("s48-op");
    actors.push(o);
    await L.seedAuth(o, { token: op.token, user: { _id: op._id, role: 4, owner_id: owner._id } });
    await L.goto(o, "/logistics/driver");
    await o.page.waitForTimeout(3000);
    L.check((await card(o).count()) === 0, "no 'Your face photo is verified' card on the dashboard");
    L.check(!/Your face photo is verified/.test(await L.bodyText(o)), "text not shown");
    await L.shot(o, "s48-dashboard-verified");

    L.sec("48b. Edit profile: the photo is the face photo (selfie only)");
    await L.goto(o, "/edit-profile", '[data-testid="operator-face-profile"]');
    const prof = o.page.locator('[data-testid="operator-face-profile"]');
    L.check((await prof.getAttribute("data-status")) === "verified", "photo section shows Verified");
    L.check(/Verified by Simba Tasker/.test(await prof.innerText()), "chip 'Verified by Simba Tasker'");
    L.check(/profile photo and the face Simba Tasker checks/.test(await prof.innerText()), "explains it's one photo");
    L.check((await o.page.locator("#upload-profile").count()) === 0, "no gallery profile-picture picker");
    await prof.scrollIntoViewIfNeeded();
    await L.shot(o, "s48-profile-verified");

    L.sec("48c. Update with a selfie from Edit profile");
    await o.page.evaluate((src) => { window.__e2eFaceSrc = src; window.__e2eRealCamera = false; window.__e2eCameraError = null; }, `data:image/jpeg;base64,${require("fs").readFileSync(DOCS.face(6)).toString("base64")}`);
    await prof.locator('[data-testid="operator-face-update"]').click();
    await o.page.locator('[data-testid="face-camera-capture"]:not([disabled])').click({ timeout: 15000 });
    await o.page.locator('[data-testid="face-camera-use"]').click();
    L.check(await L.waitText(o, /Simba Tasker will check your photo/, 15000), "saved toast");
    await o.page.waitForTimeout(1500);
    L.check((await prof.getAttribute("data-status")) === "pending", "section now 'Pending check'");
    u = await user(op._id);
    L.check(u?.logistics_face_review?.status === "pending", "face back to Pending", u?.logistics_face_review?.status);
    L.check(u?.profile_image && u.profile_image === u.logistics_face_review.url, "profile_image = the new face photo", { p: u?.profile_image, f: u?.logistics_face_review?.url });
    await L.shot(o, "s48-profile-pending");
    await L.goto(o, "/logistics/driver");
    await card(o).first().waitFor({ timeout: 15000 }).catch(() => {});
    L.check((await card(o).first().getAttribute("data-status").catch(() => "")) === "pending", "dashboard card back while it's checked");
    L.check(/checking your face photo/i.test(await card(o).first().innerText().catch(() => "")), "'Simba Tasker is checking your face photo.'");

    L.sec("48d. API: profile save can't change an operator's photo");
    const before = (await user(op._id)).profile_image;
    const r = await L.apiForm("POST", "/customer/createProfile", { token: op.token, body: { full_name: "Blessing Ncube" }, files: [["profile_image", DOCS.face(7)]] });
    L.check(r?.success !== false, "profile saved", r?.message);
    L.check((await user(op._id)).profile_image === before, "profile_image unchanged (still the face photo)");

    L.sec("48e. Owner keeps the profile picture picker (company picture)");
    const ow = await L.actor("s48-owner");
    actors.push(ow);
    await L.seedAuth(ow, { token: owner.token, user: { _id: owner._id, role: 4 } });
    await L.goto(ow, "/edit-profile");
    await ow.page.waitForSelector("#upload-profile", { state: "attached", timeout: 20000 }).catch(() => {});
    L.check((await ow.page.locator("#upload-profile").count()) === 1, "owner: picker shown");
    L.check((await ow.page.locator('[data-testid="operator-face-profile"]').count()) === 0, "owner: no operator face section");
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s48-crash").catch(() => {});
  }
  F.pageChecks(actors);
  await L.done();
})();
