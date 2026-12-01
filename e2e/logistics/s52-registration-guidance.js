/* Stage 52 — registration guidance and layout fixes (client point 4 + 30 Nov UI review).
 * Web only; no API change.
 *  a Sign-up: "What you'll need" box; step 2 lists only required documents (Company: registration +
 *    owner ID, Individual: owner ID); optional ones "added any time after sign-up in Edit profile";
 *    one consistent approval message
 *  b Code page names WhatsApp / email (masked) and "Last step of sign-up"
 *  c Pending owner: dashboard "Getting started" checklist (Step 2 of 6), pop-up with required
 *    documents only, Business documents page without the duplicate yellow banner, Edit profile
 *    keeps all four documents
 *  d Add equipment: plate / chassis / VIN on one row, no "Allow direct booking" checkbox,
 *    "Who operates this?" choice + its details in ONE box, no repeated to-do line
 *  e Approved owner adds a truck → "saved — what happens next" panel; checklist moves to
 *    "papers verified"; after the check and going live → "You're all set" + "now visible" toast
 *  f Invite operator form: normal checkbox, gap between Send invite and Cancel */
const L = require("./lib");
const F = require("./fleet-helpers");
const DOCS = require("./docs");

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = Date.now().toString(36).slice(-5);
  const d = await L.db();
  const actors = [];
  const base = 775000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const emails = [];
  const authAs = async (name, who, opts) => {
    const a = await L.actor(name, opts);
    actors.push(a);
    await L.seedAuth(a, { token: who.token, user: { _id: who._id, role: 4, owner_id: who.owner_id || null } });
    return a;
  };
  const docRows = (page, scope = "") => page.locator(`${scope} .log-signup-doc`).evaluateAll((els) => els.map((e) => e.dataset.doc));
  const closePopup = async (page) => {
    await page.locator(".log-onboard-later").click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300);
  };

  try {
    L.sec("52a. Sign-up: what you'll need, required documents only, one approval message");
    const s = await L.actor("s52-signup");
    actors.push(s);
    await L.goto(s, "/sign-up?role=4", "form");
    await s.page.evaluate(() => localStorage.clear());
    await L.goto(s, "/sign-up?role=4", "form");
    const need = s.page.locator('[data-testid="signup-what-you-need"]');
    L.check(await need.isVisible(), "'What you'll need' box on step 1");
    L.check(/Owner ID/.test(await need.innerText()) && /ZINARA/.test(await need.innerText()), "it lists the owner ID and the road licence for trucks", await need.innerText());
    await s.page.fill("#full_name", "Guide Check");
    await s.page.fill("#company_name", "Guide Haulage");
    await s.page.fill("#email", `s52.signup.${tag}@e2e.example.com`);
    await L.typePhone(s.page.locator("#phone"), "+263", num(1).slice(-9));
    await s.page.fill("#password", "Passw0rd!");
    await s.page.fill("#confirmPassword", "Passw0rd!");
    await s.page.locator(".signup-step-next").click();
    await s.page.locator('.signup-step[data-step="2"]').waitFor({ state: "visible", timeout: 15000 });
    L.check((await docRows(s.page)).join() === "business_registration,owner_id", "Company (default): registration + owner ID only", (await docRows(s.page)).join());
    await s.page.locator('input[name="logistics_owner_type"][value="individual"]').check({ force: true });
    L.check((await docRows(s.page)).join() === "owner_id", "Individual: owner ID only", (await docRows(s.page)).join());
    await s.page.locator('input[name="logistics_owner_type"][value="company"]').check({ force: true });
    L.check(!(await s.page.locator("#biz-tax, #biz-address_proof").count()), "no tax certificate / proof of address rows");
    L.check(/Edit profile/.test(await s.page.locator('[data-testid="signup-optional-later"]').innerText().catch(() => "")), "'Optional documents … in Edit profile → Business documents'");
    const note = await s.page.locator(".log-signup-docs__note").first().innerText();
    L.check(/add your units and operators straight after/i.test(note) && !/once it's approved\. PDF/.test(note), "consistent approval message (add units now; customers see them once approved)", note);
    await L.shot(s, "s52-signup-step2");
    await s.page.evaluate(() => localStorage.clear());

    L.sec("52b. Code page says where the code went");
    const pOwner = { ...C.slot("owner", "s52", 0), name: "Rumbi Chari", company: "Chari Freight", email: `s52.owner.${tag}@${C.DOMAIN}`, phone: num(2) };
    emails.push(pOwner.email);
    await F.resetPeople([pOwner.email]);
    const pending = await F.makeOwner(pOwner, { approve: false });
    const o = await L.actor("s52-otp");
    actors.push(o);
    await L.goto(o, "/sign-up?role=4", "form");
    await o.page.evaluate(() => localStorage.setItem("signupFormData", JSON.stringify({ email: "tariro.c@gmail.com", phone: "772415836", country_code: "+263" })));
    await L.goto(o, `/otp-varification?userId=${pending._id}&role=4&otpType=3`, '[data-testid="otp-sent-to"]');
    const wa = await o.page.locator('[data-testid="otp-sent-to"]').innerText();
    L.check(/WhatsApp/.test(wa) && /•••• 5836/.test(wa), "WhatsApp chosen: 'sent … to your WhatsApp +263 •••• 5836'", wa);
    L.check(/Last step of sign-up/.test(await o.page.locator('[data-testid="otp-signup-step"]').innerText().catch(() => "")), "'Last step of sign-up' on the owner's code page");
    await L.goto(o, `/otp-varification?userId=${pending._id}&role=4&otpType=1`, '[data-testid="otp-sent-to"]');
    const em = await o.page.locator('[data-testid="otp-sent-to"]').innerText();
    L.check(/your email t•••@gmail\.com/.test(em) && !/WhatsApp/.test(em), "email chosen: 'sent … to your email t•••@gmail.com'", em);
    await o.page.evaluate(() => localStorage.clear());

    L.sec("52c. Pending owner: checklist, short pop-up, documents page, profile");
    const a = await authAs("s52-pending", pending);
    await L.goto(a, "/logistics/owner", '[data-testid="getting-started"]');
    const pop = await a.page.locator(".modal .log-bizdoc").evaluateAll((els) => els.map((e) => e.dataset.type)).catch(() => []);
    L.check(pop.join() === "business_registration,owner_id", "pop-up: only the required documents", pop.join());
    L.check((await a.page.locator('.modal [data-testid="bizdoc-optional-later"] a').getAttribute("href").catch(() => "")) === "/edit-profile", "pop-up links optional documents to Edit profile");
    await closePopup(a.page);
    const gs = a.page.locator('[data-testid="getting-started"]');
    const states = await gs.locator("li").evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.step, e.dataset.state])));
    L.check(states.account === "done" && states.documents === "todo" && states.approval === "wait" && states.unit === "todo", "checklist: account done, documents to do, approval waiting, unit to do", JSON.stringify(states));
    const head = await gs.locator(".log-setup__head").innerText();
    L.check(/Welcome, Chari Freight/.test(head) && /Step 2 of 6: Business documents/.test(head), "'Welcome, <company>' + 'Step 2 of 6: Business documents'", head);
    L.check((await gs.locator('li[data-step="documents"] a').getAttribute("href")) === "/logistics/owner/verification", "next action: Upload documents");
    L.check(await a.page.locator(".log-approval-banner").isVisible().catch(() => false), "dashboard keeps the 'waiting for approval' banner");
    await L.shot(a, "s52-checklist-pending");
    await L.goto(a, "/logistics/owner/verification", ".log-bizdoc");
    L.check(!(await a.page.locator(".log-approval-banner").count()), "Business documents page: no duplicate yellow banner");
    L.check((await a.page.locator(".log-bizdoc-status").count()) === 1, "one status callout on the page");
    L.check((await a.page.locator(".log-bizdoc").count()) === 4, "the page lists all four documents");
    await L.goto(a, "/edit-profile", ".log-bizdoc");
    const prof = await a.page.locator(".log-bizdoc").evaluateAll((els) => els.map((e) => e.dataset.type));
    L.check(["tax", "address_proof"].every((t) => prof.includes(t)), "Edit profile keeps tax certificate + proof of address", prof.join());

    L.sec("52d. Add equipment form layout");
    await L.goto(a, "/logistics/owner/fleet/add", "form.log-fleet-form");
    await closePopup(a.page);
    const tops = await a.page.locator(".log-identity-row > .log-field").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    L.check(tops.length === 3 && new Set(tops).size === 1, "plate, chassis and VIN on one row", tops.join());
    L.check(!(await a.page.getByText("Allow direct booking from Hub / Search").count()), "no 'Allow direct booking' checkbox on Add");
    const box = a.page.locator('[data-testid="who-operates-box"]').first();
    L.check((await box.locator('[data-testid="operated-by-self-panel"]').count()) === 1, "'I operate it myself' setup is inside the same box");
    const items = await box.locator('[data-testid="owner-operator-blocks"] li').allInnerTexts();
    L.check(items.some((t) => /Add your face photo/.test(t)) && !items.some((t) => /^Upload your face photo/.test(t)), "to-do list without the repeated face-photo line", items.join(" | "));
    L.check(/Set up once to operate it yourself/.test(await box.innerText()) && !/Do this once\./.test(await box.innerText()), "one heading, no duplicate 'Do this once' note");
    await L.chooseOperatedBy(box, "invite");
    L.check((await box.locator('[data-testid="unit-op-invite"]').count()) === 1, "'Invite a new operator' fields inside the box");
    const optTops = await box.locator(".log-who-operates__opt").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    L.check(optTops.length === 4 && new Set(optTops).size === 1, "the four choices on one row", optTops.join());
    await L.chooseOperatedBy(box, "existing");
    L.check((await box.locator('[data-field="op_existing"]').count()) === 1, "'One of my operators' picker inside the box");
    await L.chooseOperatedBy(box, "later");
    L.check(/Every unit needs someone to operate it/.test(await box.innerText()), "'Every unit needs someone…' note inside the box");
    await L.shot(a, "s52-who-operates-box");

    L.sec("52e. Approved owner: add a truck → what happens next → all set");
    const aOwner = { ...C.slot("owner", "s52", 1), name: "Farai Ncube", company: "Ncube Transport", email: `s52.ready.${tag}@${C.DOMAIN}`, phone: num(3) };
    emails.push(aOwner.email);
    await F.resetPeople([aOwner.email]);
    const ready = await F.makeOwner(aOwner);
    const r = await authAs("s52-ready", ready);
    await L.goto(r, "/logistics/owner", '[data-testid="getting-started"]');
    await closePopup(r.page);
    let st = await r.page.locator('[data-testid="getting-started"] li').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.step, e.dataset.state])));
    L.check(st.documents === "done" && st.approval === "done" && st.unit === "todo", "approved: documents + approval done, unit to do", JSON.stringify(st));
    L.check((await r.page.locator('[data-testid="getting-started"] li[data-step="unit"] a').getAttribute("href")) === "/logistics/owner/fleet/add", "next action: Add equipment");
    // Add a truck through the form
    const truck = C.unit("truck", 520);
    const plate = `AGS${String(base).slice(-4)}`;
    await L.goto(r, "/logistics/owner/fleet/add", "form.log-fleet-form");
    await r.page.fill('input[placeholder="Truck 1"]', "Hino Guide 52");
    await r.page.fill('input[placeholder="e.g. AEB 1234"]', plate);
    await r.page.locator('[data-testid="unit-capacity"]').fill("12", { timeout: 1500 }).catch(() => {});
    await r.page.locator(".log-location-btn").first().click();
    await r.page.waitForSelector(".simba-book-loc-modal");
    await r.page.waitForTimeout(2500);
    await r.page.locator(".simba-book-loc-modal .btn-primary").click();
    await L.addUnitPhotos(r.page);
    const rego = L.docRow(r.page, "Road licence").first();
    await rego.locator("input[type=file]").setInputFiles(await L.docFile("rego", { owner: ready.company, plate, kind: "vehicle", expires: DOCS.addMonths(8) }));
    await L.pickDate(r.page, rego.locator(".log-doc-row__expiry input"), 8);
    await L.chooseOperatedBy(r.page, "later");
    await r.page.locator('form.log-fleet-form button[type="submit"]').click();
    const panel = r.page.locator('[data-testid="unit-saved-panel"]');
    L.check(await panel.waitFor({ timeout: 20000 }).then(() => true).catch(() => false), "'<unit> saved — what happens next' panel after saving");
    const pst = await panel.locator("li").evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.step, e.className.replace("is-", "")])));
    L.check(pst.saved === "done" && pst.docs === "wait" && pst.run === "todo" && pst.live === "wait", "panel: saved ✓, papers waiting for the check, who runs it to do, customers later", JSON.stringify(pst));
    L.check(/waiting for Simba Tasker's document check/i.test(await panel.innerText()), "says the papers wait for Simba Tasker's check");
    const unit = await d.collection("logistics_assets").findOne({ registration: plate });
    L.check(Boolean(unit) && (await panel.locator("a", { hasText: "Open unit" }).getAttribute("href")) === `/logistics/owner/fleet/${unit?._id}`, "'Open unit' opens the new unit");
    L.check((await panel.locator("a", { hasText: "Invite operator" }).count()) === 1, "'Invite operator' offered (nobody runs it yet)");
    await L.shot(r, "s52-saved-panel");
    await L.goto(r, "/logistics/owner", '[data-testid="getting-started"]');
    await r.page.waitForTimeout(800);
    st = await r.page.locator('[data-testid="getting-started"] li').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.step, e.dataset.state])));
    L.check(st.unit === "done" && st.papers === "wait" && st.live === "todo", "checklist: unit done, papers waiting, visible to customers to do", JSON.stringify(st));
    L.check(/Step 5 of 6: Unit papers verified/.test(await r.page.locator('[data-testid="getting-started"] .log-setup__head').innerText()), "'Step 5 of 6: Unit papers verified'");
    // Simba verifies, the owner operates it and goes live
    await L.verifyDocs("asset", unit._id);
    await F.enableSelfOperator(ready);
    await L.api("PATCH", `/logistics/asset/${unit._id}`, { token: ready.token, body: { operated_by: "self" } });
    const live = await F.goLive(ready, String(unit._id));
    L.check(live?.success !== false, "owner goes live on the truck", live?.message);
    await r.page.reload({ waitUntil: "domcontentloaded" });
    const done = await r.page.locator('[data-testid="getting-started"].is-complete').waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
    L.check(done, "checklist: 'You're all set ✓'");
    L.check(await L.waitText(r, /Hino Guide 52 is now visible to customers/, 8000), "toast: '<unit> is now visible to customers ✓'");
    await L.shot(r, "s52-all-set");
    await r.page.locator('[data-testid="getting-started"] button', { hasText: "Hide" }).click();
    await r.page.reload({ waitUntil: "domcontentloaded" });
    await r.page.waitForTimeout(1500);
    L.check(!(await r.page.locator('[data-testid="getting-started"]').count()), "hidden once dismissed");
    await F.goOffline(ready);

    L.sec("52f. Invite operator form: checkbox and button spacing");
    await L.goto(r, "/logistics/owner/operators/add", "form");
    const cb = await r.page.locator('.log-invite-via__opt input[type="checkbox"]').first().boundingBox();
    L.check(cb && Math.round(cb.width) <= 20 && Math.round(cb.height) <= 20, "'Send invite link via' checkbox is a normal box (not stretched)", cb && `${Math.round(cb.width)}x${Math.round(cb.height)}`);
    const btns = await r.page.locator(".log-form-actions .logistics-cta").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((b) => [b.left, b.right, b.top]));
    const gap = btns.length >= 2 ? Math.round(btns[1][0] - btns[0][1]) : -1;
    L.check(gap >= 8 && Math.round(btns[0][2]) === Math.round(btns[1][2]), "Send invite and Cancel: aligned, with a gap", `${gap}px`);
    await L.shot(r, "s52-invite-form");
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s52-crash").catch(() => {});
  }
  F.pageChecks(actors);
  await F.resetPeople(emails).catch(() => {});
  await L.done();
})();
