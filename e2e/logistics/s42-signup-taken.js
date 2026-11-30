/* Stage 42 — sign-up says "already registered" on step 1 (27 Nov 2026):
 * a taken email / phone shows an inline error with a Sign in link as soon as the
 * field is left, "Next: business documents" and Sign Up stay on step 1, a free
 * email goes through. Register itself matches the email whatever its case. */
const L = require("./lib");

const OWNER_SIGNUP = "/sign-up?role=4";
const CUSTOMER_SIGNUP = "/sign-up?role=1";

async function takenText(page, kind) {
  const el = page.locator(`.signup-taken--${kind}`).first();
  return (await el.waitFor({ state: "visible", timeout: 8000 }).then(() => true).catch(() => false))
    ? (await el.innerText()).trim()
    : "";
}

async function fillOwnerStep1(page, { email, cc, phone }) {
  await page.fill("#full_name", "Taken Check");
  await page.fill("#company_name", "Taken Check Haulage");
  await page.fill("#email", email);
  await page.locator("#email").blur();
  await L.typePhone(page.locator("#phone"), cc, phone);
  await page.locator("#phone").blur();
  await page.fill("#password", "Passw0rd!");
  await page.fill("#confirmPassword", "Passw0rd!");
}

(async () => {
  const RUN = Date.now().toString(36).slice(-6);
  const actors = [];
  try {
    const holder = await L.makeCustomer(`signup.taken.${RUN}`);
    const mixed = holder.email.split("@")[0].toUpperCase() + "@" + holder.email.split("@")[1];

    L.sec("42a. API: /user/check-available and register use the same rule");
    const chk = (body) => L.api("POST", "/user/check-available", { body }).then((r) => r?.data || {});
    let r = await chk({ email: mixed, role: 4 });
    L.check(r.email_taken === true && r.phone_taken === false, "owner: taken email found whatever its case", JSON.stringify(r));
    r = await chk({ country_code: holder.cc, phone_number: `0${holder.phone}`, role: 4 });
    L.check(r.phone_taken === true, "owner: taken phone found (with a trunk 0 too)", JSON.stringify(r));
    r = await chk({ email: `free.${RUN}@e2e.example.com`, role: 4 });
    L.check(r.email_taken === false && r.phone_taken === false, "owner: free email is free", JSON.stringify(r));
    r = await chk({ email: holder.email, country_code: holder.cc, phone_number: holder.phone, role: 1 });
    L.check(r.email_taken === true && r.phone_taken === false, "customer: email taken, phone not checked (customer register allows it)", JSON.stringify(r));
    L.check(!("_id" in r) && !("role" in r), "answer says nothing about who holds it", Object.keys(r).join(","));
    const reg = await L.api("POST", "/logistics/auth/register", {
      body: { email: mixed, full_name: "X", company_name: "Y", country_code: "+263", phone_number: "771111111" },
    });
    L.check(/already registered/i.test(reg?.message || ""), "register refuses the same email in capitals", reg?.message);

    L.sec("42b. Owner sign-up: taken email and phone shown on step 1");
    const a = await L.actor("signup-taken");
    actors.push(a);
    await L.goto(a, OWNER_SIGNUP, "form");
    await fillOwnerStep1(a.page, { email: holder.email, cc: holder.cc, phone: holder.phone });
    const et = await takenText(a.page, "email");
    L.check(/already registered/i.test(et) && /Sign in/.test(et), "email: 'already registered … Sign in' under the field", et);
    const pt = await takenText(a.page, "phone");
    L.check(/already registered/i.test(pt), "phone: 'already registered' under the field", pt);
    const href = await a.page.locator(".signup-taken--email a").getAttribute("href");
    L.check(/^\/login\?/.test(href || "") && /role=4/.test(href) && href.includes(encodeURIComponent(holder.email)), "Sign in link opens login with the role and the email", href);
    await L.shot(a, "s42-owner-taken");
    await a.page.locator(".signup-step-next").click();
    await a.page.waitForTimeout(1500);
    L.check(await a.page.locator('.signup-step[data-step="2"]').isHidden(), "Next: business documents stays on step 1");

    L.sec("42c. Changing to a free email and number clears the errors and reaches step 2");
    await a.page.fill("#email", `free.${RUN}@e2e.example.com`);
    await a.page.locator("#email").blur();
    await L.typePhone(a.page.locator("#phone"), "+263", `77${String(Date.now()).slice(-7)}`);
    await a.page.locator("#phone").blur();
    await a.page.waitForTimeout(1500);
    L.check(!(await a.page.locator(".signup-taken").count()), "no 'already registered' error left");
    await a.page.locator(".signup-step-next").click();
    const step2 = await a.page.locator('.signup-step[data-step="2"]').waitFor({ state: "visible", timeout: 8000 }).then(() => true).catch(() => false);
    L.check(step2, "Next opens step 2 (business documents)");

    L.sec("42d. Customer sign-up: taken email blocks Sign Up before the code is sent");
    const c = await L.actor("signup-taken-customer");
    actors.push(c);
    await L.goto(c, CUSTOMER_SIGNUP, "form");
    await c.page.fill("#email", holder.email);
    await c.page.locator("#email").blur();
    const ct = await takenText(c.page, "email");
    L.check(/already registered/i.test(ct), "customer form shows the same error", ct);
    const cHref = await c.page.locator(".signup-taken--email a").getAttribute("href").catch(() => "");
    L.check(/role=1/.test(cHref || ""), "Sign in link keeps the customer role", cHref);
    await L.shot(c, "s42-customer-taken");

    L.sec("42e. Sign in link opens login with the email filled in");
    await c.page.locator(".signup-taken--email a").click();
    await c.page.waitForURL(/\/login/, { timeout: 10000 }).catch(() => {});
    L.check(/\/login\?/.test(c.page.url()), "lands on the login page", c.page.url());
    const loginEmail = await c.page.locator('input[placeholder="Enter your email"]').inputValue().catch(() => "");
    L.check(loginEmail === holder.email, "login email already filled in", loginEmail);

    L.sec("42f. Provider and Corporate sign-up: Sign Up stays on the form, no code sent");
    for (const [role, label] of [[2, "Provider"], [3, "Corporate"]]) {
      const x = await L.actor(`signup-taken-r${role}`);
      actors.push(x);
      await L.goto(x, `/sign-up?role=${role}`, "form");
      await x.page.fill("#email", holder.email.toUpperCase());
      await L.typePhone(x.page.locator("#phone"), "+263", `77${String(Date.now()).slice(-7)}`);
      await x.page.fill("#password", "Passw0rd!");
      await x.page.fill("#confirmPassword", "Passw0rd!");
      await x.page.locator("#terms").check();
      await x.page.locator('form button[type="submit"]').first().click();
      const t = await takenText(x.page, "email");
      L.check(/already registered/i.test(t), `${label}: email typed in capitals is found taken`, t);
      await x.page.waitForTimeout(1500);
      L.check(!(await x.page.locator(".otp-selection-modal-wrap").isVisible().catch(() => false)), `${label}: Sign Up doesn't open the code window`);
      const h = await x.page.locator(".signup-taken--email a").getAttribute("href").catch(() => "");
      L.check(new RegExp(`role=${role}`).test(h || ""), `${label}: Sign in link keeps role ${role}`, h);
    }

    L.sec("42g. Owner: email taken after step 1 → Skip for now goes back to step 1");
    const g = await L.actor("signup-taken-skip");
    actors.push(g);
    const lateEmail = `late.${RUN}@yopmail.com`;
    await L.goto(g, OWNER_SIGNUP, "form");
    await fillOwnerStep1(g.page, { email: lateEmail, cc: "+263", phone: `77${String(Date.now() + 7).slice(-7)}` });
    await g.page.locator(".signup-step-next").click();
    const onStep2 = await g.page.locator('.signup-step[data-step="2"]').waitFor({ state: "visible", timeout: 8000 }).then(() => true).catch(() => false);
    L.check(onStep2, "free email reaches step 2");
    const users = (await L.db()).collection("users");
    const late = await users.insertOne({ email: lateEmail, full_name: "Someone Else", role: 1, email_verified: 1, phone_verified: 0, is_deleted: 0, createdAt: new Date() });
    await g.page.locator("#terms").check();
    await g.page.locator(".signup-step-skip").click();
    const back = await g.page.locator('.signup-step[data-step="1"]').waitFor({ state: "visible", timeout: 10000 }).then(() => true).catch(() => false);
    L.check(back, "Skip for now returns to step 1");
    const gt = await takenText(g.page, "email");
    L.check(/already registered/i.test(gt), "and shows the email is now registered", gt);
    L.check(!(await g.page.locator(".otp-selection-modal-wrap").isVisible().catch(() => false)), "no code window opened");
    await L.shot(g, "s42-skip-taken");
    await users.deleteOne({ _id: late.insertedId });

    L.sec("42g2. Owner: undeliverable email found at Skip → back on step 1 with the message");
    const u = await L.actor("signup-bad-email-skip");
    actors.push(u);
    await L.goto(u, OWNER_SIGNUP, "form");
    await fillOwnerStep1(u.page, { email: `typo.${RUN}@gmail.comcom`, cc: "+263", phone: `77${String(Date.now() + 11).slice(-7)}` });
    await u.page.locator(".signup-step-next").click();
    L.check(await u.page.locator('.signup-step[data-step="2"]').waitFor({ state: "visible", timeout: 8000 }).then(() => true).catch(() => false), "format is fine, so step 2 opens");
    await u.page.locator("#terms").check();
    await u.page.locator(".signup-step-skip").click();
    const uBack = await u.page.locator('.signup-step[data-step="1"]').waitFor({ state: "visible", timeout: 10000 }).then(() => true).catch(() => false);
    L.check(uBack, "Skip for now returns to step 1");
    const uErr = (await u.page.locator(".field-error").first().innerText().catch(() => "")).trim();
    L.check(/receive email|did you mean|valid email/i.test(uErr), "the email message is visible", uErr);
    await L.shot(u, "s42-bad-email-skip");

    L.sec("42h. Unfinished sign-ups and the phone at register");
    const halfEmail = `half.${RUN}@e2e.example.com`;
    const half = await users.insertOne({ email: halfEmail, role: 4, email_verified: 0, phone_verified: 0, country_code: "+263", phone_number: `71${String(Date.now()).slice(-7)}`, is_deleted: 0, createdAt: new Date() });
    r = await chk({ email: halfEmail, role: 4 });
    L.check(r.email_taken === false, "owner: an unfinished (unverified) owner sign-up doesn't count — they can finish it", JSON.stringify(r));
    r = await chk({ email: halfEmail, role: 1 });
    L.check(r.email_taken === true, "customer: the same email counts (customer register refuses any existing email)", JSON.stringify(r));
    const regPhone = await L.api("POST", "/logistics/auth/register", {
      body: { email: `phone.${RUN}@e2e.example.com`, full_name: "X", company_name: "Y", country_code: holder.cc, phone_number: holder.phone, password: "Passw0rd!", role: 4 },
    });
    L.check(/already registered/i.test(regPhone?.message || ""), "register refuses a free email with a taken phone", regPhone?.message);
    const regMix = await L.api("POST", "/logistics/auth/register", {
      body: { email: halfEmail, full_name: "X", company_name: "Y", country_code: holder.cc, phone_number: holder.phone, password: "Passw0rd!", role: 4 },
    });
    L.check(/already registered/i.test(regMix?.message || ""), "unfinished sign-up's email + someone's verified phone → still refused", regMix?.message);
    await users.deleteOne({ _id: half.insertedId });
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s42-crash").catch(() => {});
  }
  await L.done();
})();
