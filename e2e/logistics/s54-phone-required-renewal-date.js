/* Stage 54 — client feedback 1 Dec 2026.
 * 1  Website: a replacement ZINARA licence must carry the NEW expiry date. The unit Edit form
 *    no longer keeps the old copy's date when a new file is picked (the calendar asks again),
 *    a soon-to-expire copy that's not checked yet also gets "Upload renewal" (with the
 *    calendar), and the API refuses a renewal with the current copy's date (DOC_EXPIRY_SAME).
 * 2  Owners, operators and providers must add a phone (Google / Apple sign-up has none):
 *    new accounts get a popup that can't be closed; older accounts get "Remind me later" +
 *    a bar, and it comes back next sign-in; customers aren't asked. Phone saved by code.
 *    Admin "Phone missing" filters; reminder every 3 days (in-app + push + email).
 * Run with E2E_WEB=https://localhost:3000 (the web app) and the test API on :4099. */
const L = require("./lib");
const F = require("./fleet-helpers");

const { OID } = F;
const DAY = 864e5;
const ymdIn = (days) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

async function waitCode(since, phoneTail, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const hit = F.outbox(since).filter((m) => m.channel === "whatsapp" && String(m.to).endsWith(phoneTail));
    if (hit.length) return String(hit[hit.length - 1].variables?.["1"] || "");
    await new Promise((r) => setTimeout(r, 400));
  }
  return "";
}

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "") + Date.now().toString(36).slice(-4);
  const d = await L.db();
  const actors = [];
  const base = 778000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const user = (id) => d.collection("users").findOne({ _id: OID(id) });
  const regos = async (unitId) =>
    ((await d.collection("logistics_assets").findOne({ _id: OID(unitId) }))?.documents || []).filter((x) => x.type === "rego");
  const setCurrentRego = (unitId, patch) =>
    d.collection("logistics_assets").updateOne(
      { _id: OID(unitId) },
      { $set: Object.fromEntries(Object.entries(patch).map(([k, v]) => [`documents.$[c].${k}`, v])) },
      { arrayFilters: [{ "c.type": "rego", "c.replaces": { $exists: false } }] }
    );
  const authAs = async (name, who, role = 4) => {
    const a = await L.actor(name);
    a.keepPhoneGate = true; // this stage checks the phone popup itself
    actors.push(a);
    await L.seedAuth(a, { token: who.token, user: { _id: who._id, role, owner_id: who.owner_id || null } });
    return a;
  };
  const emails = {
    owner: `s54.owner.${tag}@${C.DOMAIN}`,
    old: `s54.oldowner.${tag}@${C.DOMAIN}`,
    prov: `s54.provider.${tag}@${C.DOMAIN}`,
    cust: `s54.customer.${tag}@${C.DOMAIN}`,
  };

  try {
    // ───────────────────────── 1. ZINARA renewal date ─────────────────────────
    L.sec("54.1 Fixtures: approved owner, truck whose ZINARA expires in 20 days");
    await F.resetPeople(Object.values(emails));
    const pOwner = { ...C.slot("owner", "s54", 0), email: emails.owner, phone: num(1) };
    const owner = await F.makeOwner(pOwner);
    const plate = `AGS${String(base).slice(-4)}`;
    const unit = await F.makeUnit(owner, { name: "Isuzu FTR Msasa", plate, make: "Isuzu", model: "FTR", year: 2019 });
    const oldYmd = ymdIn(20);
    await setCurrentRego(unit._id, { expires: new Date(`${oldYmd}T00:00:00Z`) });

    L.sec("54.1a Edit form: a new ZINARA file clears the old date — the calendar asks for the new one");
    const ow = await authAs("s54-owner", owner);
    await L.goto(ow, `/logistics/owner/fleet/${unit._id}`, ".log-doc-list");
    await ow.page.getByRole("button", { name: "Edit details" }).click();
    const row = ow.page.locator('li.log-doc-row[data-field="doc-rego"]');
    await row.waitFor({ timeout: 10000 });
    const dateBox = row.locator(".log-dp-input");
    L.check((await dateBox.inputValue()) !== "", "before: the current copy's date shows", await dateBox.inputValue());
    const pdf = await L.docFile("rego", { owner: owner.company, plate, kind: "vehicle", expires: new Date(Date.now() + 400 * DAY) });
    await row.locator('input[type="file"]').setInputFiles(pdf);
    await ow.page.waitForTimeout(400);
    L.check((await dateBox.inputValue()) === "", "after picking the new file: date is empty", await dateBox.inputValue());
    const req = row.locator('[data-testid="doc-expiry-required-rego"]');
    L.check(await req.isVisible().catch(() => false), "red 'Pick the new expiry date' message", await req.innerText().catch(() => ""));
    await L.shot(ow, "s54-edit-new-file-needs-date");
    await ow.page.getByRole("button", { name: "Save changes" }).click();
    L.check(await L.waitText(ow, /expiry date is required/i, 8000), "save refused without the new date");
    L.check((await regos(unit._id)).length === 1, "DB: nothing uploaded yet");
    const newYmd = ymdIn(400);
    await L.setDateInput(ow.page, dateBox, newYmd);
    await ow.page.getByRole("button", { name: "Save changes" }).click();
    await ow.page.waitForTimeout(2500);
    let copies = await regos(unit._id);
    const renewal = copies.find((x) => x.replaces) || copies.find((x) => x.review?.status === "pending");
    L.check(Boolean(renewal), "DB: renewal saved", copies.map((x) => x.review?.status));
    L.check(renewal && new Date(renewal.expires).toISOString().slice(0, 10) === newYmd, "renewal carries the NEW expiry date", renewal?.expires);

    L.sec("54.1b API refuses a renewal with the current copy's date (old clients)");
    await d.collection("logistics_assets").updateOne({ _id: OID(unit._id) }, { $pull: { documents: { type: "rego", replaces: { $exists: true } } } });
    const same = await L.apiForm("PATCH", `/logistics/asset/${unit._id}`, {
      token: owner.token,
      body: { document_types: ["rego"], document_expires: [oldYmd], document_names: ["zinara.pdf"] },
      files: [["documents", pdf]],
    });
    L.check(same?.success === false && same?.data?.code === "DOC_EXPIRY_SAME", "same date → DOC_EXPIRY_SAME", same?.message);
    L.check((await regos(unit._id)).length === 1, "DB: still one ZINARA");

    L.sec("54.1c Not-yet-checked ZINARA near expiry gets 'Upload renewal' with the calendar");
    await setCurrentRego(unit._id, { "review.status": "pending" });
    await L.goto(ow, `/logistics/owner/fleet/${unit._id}`, ".log-doc-list");
    const replaceBtn = ow.page.locator('li[data-doc-anchor="rego"] [data-testid="doc-replace"]').first();
    L.check(await replaceBtn.isVisible().catch(() => false), "'Upload renewal' shows on a pending copy 20 days from expiry");
    await replaceBtn.locator("input[type=file]").setInputFiles(pdf);
    const confirm = ow.page.locator('[data-testid="doc-replace-confirm"]');
    L.check(await confirm.waitFor({ timeout: 8000 }).then(() => true).catch(() => false), "confirm step opens");
    L.check(await confirm.locator(".log-dp-input").isVisible(), "with the expiry calendar");
    L.check(await confirm.locator('[data-testid="doc-replace-upload"]').isDisabled(), "Upload disabled until a date is picked");
    await L.shot(ow, "s54-pending-upload-renewal");
    await setCurrentRego(unit._id, { "review.status": "verified" });

    // ───────────────────────── 2. Compulsory phone ─────────────────────────
    L.sec("54.2 Fixtures: Google sign-ups without a phone (new provider, older owner) + customer");
    const now = new Date();
    const ins = async (email, role, extra = {}) => {
      const _id = new L.mongoose.Types.ObjectId();
      await d.collection("users").insertOne({
        _id, email, full_name: `S54 ${role}`, role, owner_id: null, email_verified: 1, account_verified: 1, is_completeProfile: 1, is_deleted: 0,
        is_social: 1, social_platform: 1, social_id: `s54-${tag}-${role}-${Date.now()}`, createdAt: now, updatedAt: now, status: 1, ...extra,
      });
      return { _id: String(_id), token: L.tokenFor(_id), role };
    };
    const prov = await ins(emails.prov, 2);
    const oldOwner = await F.makeOwner({ ...C.slot("owner", "s54", 1), email: emails.old, phone: "" }, { createdDaysAgo: 40 });
    await d.collection("users").updateOne({ _id: OID(oldOwner._id) }, { $set: { phone_number: "", country_code: "" } });
    const cust = await ins(emails.cust, 1);

    let prof = await L.api("GET", "/customer/getProfile", { token: prov.token });
    L.check(prof?.data?.phone_required === true && prof?.data?.phone_strict === true, "API: new provider → phone_required + strict", { r: prof?.data?.phone_required, s: prof?.data?.phone_strict });
    prof = await L.api("GET", "/logistics/me", { token: oldOwner.token });
    L.check(prof?.data?.user?.phone_required === true && prof?.data?.user?.phone_strict === false, "API: older owner → required, not strict", { r: prof?.data?.user?.phone_required, s: prof?.data?.user?.phone_strict });
    prof = await L.api("GET", "/customer/getProfile", { token: cust.token });
    L.check(prof?.data?.phone_required === false, "API: customer → not required");

    L.sec("54.2a New Google provider: popup can't be closed, phone added by code");
    const pa = await authAs("s54-provider", prov, 2);
    await L.goto(pa, "/");
    const modal = pa.page.locator('[data-testid="phone-required-modal"]');
    L.check(await modal.waitFor({ timeout: 15000 }).then(() => true).catch(() => false), "'Add your phone number' popup shows");
    L.check((await modal.getAttribute("data-strict")) === "1", "strict (account made today)");
    L.check(!(await pa.page.locator('[data-testid="phone-required-later"]').count()), "no 'Remind me later'");
    L.check(await pa.page.locator('[data-testid="phone-required-signout"]').isVisible(), "only 'Sign out' leaves it");
    await pa.page.keyboard.press("Escape");
    await pa.page.mouse.click(10, 10);
    await pa.page.waitForTimeout(500);
    L.check(await modal.isVisible(), "Esc / backdrop click don't close it");
    await L.shot(pa, "s54-phone-popup-strict");
    const provPhone = num(11);
    await L.typePhone(pa.page.locator("#profileNewPhone"), "+263", provPhone);
    let t0 = new Date().toISOString();
    await pa.page.locator(".profile-phone__send").click();
    await pa.page.waitForSelector("#profilePhoneOtp", { timeout: 15000 });
    const code = await waitCode(t0, provPhone);
    L.check(/^\d{4}$/.test(code), "code sent by WhatsApp to the number", code);
    await pa.page.locator("#profilePhoneOtp").fill(code);
    await pa.page.locator(".profile-phone__verify").click();
    L.check(await modal.waitFor({ state: "detached", timeout: 10000 }).then(() => true).catch(() => false), "popup closes after verify");
    let u = await user(prov._id);
    L.check(u.phone_number === provPhone && u.country_code === "+263" && u.phone_verified === 1, "DB: phone saved + verified", { p: u.phone_number, v: u.phone_verified });
    await L.goto(pa, "/");
    await pa.page.waitForTimeout(1500);
    L.check(!(await modal.count()), "no popup after reload");

    L.sec("54.2b Older owner: 'Remind me later' → bar, comes back next sign-in");
    const oa = await authAs("s54-oldowner", oldOwner);
    await L.goto(oa, "/logistics/owner/dashboard");
    const om = oa.page.locator('[data-testid="phone-required-modal"]');
    L.check(await om.waitFor({ timeout: 15000 }).then(() => true).catch(() => false), "popup shows for the older owner");
    L.check((await om.getAttribute("data-strict")) === "0", "not strict");
    await L.shot(oa, "s54-phone-popup-later");
    await oa.page.locator('[data-testid="phone-required-later"]').click();
    const bar = oa.page.locator('[data-testid="phone-required-bar"]');
    L.check(await bar.isVisible().catch(() => false), "slim 'Add your phone number' bar stays");
    L.check(!(await om.count()), "popup hidden");
    await L.goto(oa, "/logistics/owner/fleet");
    await oa.page.waitForTimeout(1500);
    L.check(!(await om.count()) && (await bar.isVisible().catch(() => false)), "same sign-in: bar only, no popup");
    await L.shot(oa, "s54-phone-bar");
    await bar.locator('[data-testid="phone-required-bar-add"]').click();
    L.check(await om.isVisible().catch(() => false), "'Add now' opens the popup");
    const ob = await authAs("s54-oldowner-2", { ...oldOwner, token: L.tokenFor(oldOwner._id) + "" });
    await ob.page.evaluate(() => sessionStorage.clear());
    await L.goto(ob, "/logistics/owner/dashboard");
    L.check(await ob.page.locator('[data-testid="phone-required-modal"]').waitFor({ timeout: 15000 }).then(() => true).catch(() => false), "next sign-in: popup again");

    L.sec("54.2c Customer without a phone isn't asked");
    const ca = await authAs("s54-customer", cust, 1);
    await L.goto(ca, "/");
    await ca.page.waitForTimeout(2500);
    L.check(!(await ca.page.locator('[data-testid="phone-required-modal"], [data-testid="phone-required-bar"]').count()), "no popup or bar");

    L.sec("54.2d Admin: 'Phone missing' filters");
    const at = await L.adminToken();
    const owners = await L.api("GET", `/admin/logistics/owners?page=1&limit=100&search=${encodeURIComponent(emails.old)}&phone=missing`, { token: at });
    L.check((owners?.data?.user || []).some((x) => String(x._id) === oldOwner._id), "owners list phone=missing has the older owner");
    const owners2 = await L.api("GET", `/admin/logistics/owners?page=1&limit=100&search=${encodeURIComponent(emails.owner)}&phone=missing`, { token: at });
    L.check(!(owners2?.data?.user || []).some((x) => String(x._id) === owner._id), "owner with a phone not listed");
    const provs = await L.api("GET", `/admin/getServiceUsers?page=1&limit=10&search=&type=&phone=missing`, { token: at });
    L.check(Array.isArray(provs?.data?.user) && provs.data.user.every((x) => !String(x.phone_number || "").replace(/\D/g, "") || Number(x.phone_verified) !== 1), "providers phone=missing: every row has no phone or an unverified one (3 Dec)", provs?.data?.user?.length);

    L.sec("54.2e Reminder: in-app + email once, not again within 3 days; skipped once a phone is added");
    t0 = new Date().toISOString();
    let r = F.backend(`return require("./src/utils/phoneReminderScheduler").processPhoneReminders({userIds:[require("mongoose").Types.ObjectId.createFromHexString("${oldOwner._id}"),require("mongoose").Types.ObjectId.createFromHexString("${prov._id}"),require("mongoose").Types.ObjectId.createFromHexString("${cust._id}")]})`);
    L.check(r?.sent === 1, "one reminder (older owner only: provider has a phone now, customer exempt)", r);
    // the model is registered as " Notifications" — ask it, not a guessed collection name
    const notif = F.backend(`const N=require("./src/models/Notifications");const n=await N.findOne({receiver_id:"${oldOwner._id}",type:"phone_missing"}).lean();return n&&{title:n.title}`);
    L.check(notif?.title === "Add or verify your phone number", "in-app notification 'Add or verify your phone number' (3 Dec wording)", notif);
    L.check(F.outbox(t0).some((m) => m.channel === "email" && String(m.to).toLowerCase() === emails.old), "email sent", F.outbox(t0).map((m) => `${m.channel}:${m.to}`));
    r = F.backend(`return require("./src/utils/phoneReminderScheduler").processPhoneReminders({userIds:[require("mongoose").Types.ObjectId.createFromHexString("${oldOwner._id}")]})`);
    L.check(r?.sent === 0, "same day again → nothing", r);
    r = F.backend(`return require("./src/utils/phoneReminderScheduler").processPhoneReminders({now:Date.now()+3*864e5+6e4,userIds:[require("mongoose").Types.ObjectId.createFromHexString("${oldOwner._id}")]})`);
    L.check(r?.sent === 1, "3 days later → reminded again", r);
  } catch (e) {
    L.check(false, "stage crashed", e.stack);
  } finally {
    for (const a of actors) {
      if (a.errors?.length) console.log(`  ${a.name} page errors:`, a.errors.slice(0, 3));
    }
    await F.resetPeople(Object.values(emails)).catch(() => {});
    await L.done();
  }
})();
