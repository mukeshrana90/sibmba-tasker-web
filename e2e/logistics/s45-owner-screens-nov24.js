/* Stage 45 — owner screens 24 Nov 2026 (v2.7.75, app B36, 08 §21).
 *  1 unit page: while the owner uses the unit, operator management is hidden (Manage operators, operator
 *    list / "No operator assigned yet.", pending invites, Add operator); Stop using brings it back
 *  2 unit page reads data.occupancy: on a job → chip pulses (log-chip--live), "View job" button, no Stop using;
 *    "View job" / "Open dashboard" are buttons on the fleet list, unit page and Availability
 *  3 phones: My Vehicles, Operators, Availability, Equipment lists are cards, no sideways scroll;
 *    unit "Details" is one label-left / value-right list
 *  4 Add form: carriage in one row; no Needs operator / Operators needed / Operating range; "I operate it
 *    myself" selected, the link opens the other choices; a truck asks only for the ZINARA; phone: no fleet list */
const L = require("./lib");
const F = require("./fleet-helpers");

const { OID } = F;

(async () => {
  const RUN = L.loadState().RUN || "run";
  const C = L.cast(RUN);
  const tag = String(RUN).toLowerCase().replace(/[^a-z0-9]/g, "");
  const d = await L.db();
  const actors = [];
  const base = 776000000 + (Date.now() % 900000) * 3;
  const num = (k) => String(base + k);
  const authAs = async (name, who, opts = {}) => {
    const a = await L.actor(name, opts);
    actors.push(a);
    await L.seedAuth(a, { token: who.token, user: { _id: who._id, role: who.role || 4, owner_id: who.owner_id || null } });
    return a;
  };
  const noSideScroll = (page) => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);
  const firstRowIsCard = (page, sel) =>
    page.evaluate((s) => {
      const tr = document.querySelector(`${s} tbody tr`);
      return tr ? getComputedStyle(tr).display !== "table-row" : null;
    }, sel);

  try {
    L.sec("45. Fixtures: self-operating owner, a free truck with a pending invite, a truck with an operator");
    const pOwner = { ...C.slot("owner", "s45", 0), name: "Kudakwashe Marufu", company: "Marufu Plant Hire", email: `s45.owner.${tag}@${C.DOMAIN}`, phone: num(1) };
    const opEmail = `s45.op.${tag}@${C.DOMAIN}`;
    const invEmail = `s45.invite.${tag}@${C.DOMAIN}`;
    await F.resetPeople([pOwner.email, opEmail]);
    const owner = await F.makeOwner(pOwner);
    await F.enableSelfOperator(owner);
    const T = await F.makeUnit(owner, { name: "Isuzu NPR Mabvuku", plate: `AGE${String(base).slice(-4)}`, make: "Isuzu", model: "NPR", year: 2016 });
    const T2 = await F.makeUnit(owner, { name: "Hino 300 Avondale", plate: `AGF${String(base).slice(-4)}`, make: "Hino", model: "300", year: 2018 });
    const op = await F.makeOperator(owner, { name: "Simbarashe Gumbo", email: opEmail, cc: pOwner.cc, phone: num(2) }, { assets: [T2._id] });
    op.owner_id = owner._id;
    let r = await L.api("POST", "/logistics/sub-user", { token: owner.token, body: { full_name: "Ropafadzo Mlambo", email: invEmail, send_via: ["email"], asset_ids: [T._id] } });
    L.check(r?.success !== false, "pending invite on the free truck", r?.message);
    const customer = await L.makeCustomer(`s45.cust.${tag}`);

    // ───────── 1 Operators card while the owner uses the unit ─────────
    L.sec("45 1. Unit page: operator management hidden while the owner uses the unit");
    const o = await authAs("s45-owner", owner);
    await L.goto(o, `/logistics/owner/fleet/${T._id}`, '[data-testid="use-unit-myself"]');
    const p = o.page;
    const manage = p.getByRole("button", { name: /Manage operators/ }).or(p.getByRole("link", { name: /Manage operators/ }));
    L.check((await manage.count()) > 0, "before: 'Manage operators' shown");
    L.check(await p.getByText("Ropafadzo Mlambo").first().isVisible().catch(() => false), "before: pending invite row shown");
    await p.locator('[data-testid="use-unit-myself"]').first().click();
    await p.locator('[data-testid="unit-owner-operating"]').first().waitFor({ timeout: 15000 });
    await p.waitForTimeout(800);
    L.check((await manage.count()) === 0, "owner operating: no 'Manage operators'");
    L.check(!(await p.getByText("Ropafadzo Mlambo").first().isVisible().catch(() => false)), "owner operating: pending invite rows hidden");
    L.check(!(await p.getByText("No operator assigned yet.").first().isVisible().catch(() => false)), "owner operating: no 'No operator assigned yet.'");
    L.check(!(await p.getByRole("button", { name: /^(Add operator|Replace with operator)/ }).count()), "owner operating: no Add operator picker");
    const chip = p.locator('[data-testid="unit-owner-operating"]').first();
    L.check(!(await chip.getAttribute("class")).includes("log-chip--live"), "online, no job: chip doesn't pulse");
    const dash = p.locator('[data-testid="open-operator-dashboard"]').first();
    L.check((await dash.getAttribute("class")).includes("log-unit-op__btn"), "'Open dashboard' styled as a button");
    await L.shot(o, "s45-unit-owner-operating");
    await p.locator('[data-testid="stop-using-unit"]').first().click();
    await p.locator('[data-testid="use-unit-myself"]').first().waitFor({ timeout: 15000 });
    await p.waitForTimeout(800);
    L.check((await manage.count()) > 0 && (await p.getByText("Ropafadzo Mlambo").first().isVisible().catch(() => false)), "after Stop using: operator management back");

    // ───────── 2 On a job: occupancy, pulse, View job ─────────
    L.sec("45 2. Owner on a job: data.occupancy, pulsing chip, 'View job' buttons");
    r = await L.api("POST", `/logistics/asset/${T._id}/operate-self`, { token: owner.token, body: { state: "available_now", lat: F.LAT, lng: F.LNG } });
    L.check(r?.success !== false, "owner live on the truck", r?.message);
    const job = await F.postJob(customer, { goods: `Cement bags ${tag}` });
    const q = await F.quote(owner, job, T._id);
    L.check(q?.success !== false, "owner quotes with the truck", q?.message);
    r = await F.acceptQuote(customer, job, q?.data?.quote?._id);
    L.check(r?.success !== false, "customer accepts", r?.message);
    await F.setStatus(owner, job, 2, { coordinates: [F.LNG, F.LAT] });
    const api = await L.api("GET", `/logistics/asset/${T._id}`, { token: owner.token });
    L.check(api?.data?.occupancy?.by === "owner" && String(api?.data?.occupancy?.job_id) === String(job), "GET /asset/:id → data.occupancy (owner, job)", api?.data?.occupancy);
    await L.goto(o, `/logistics/owner/fleet/${T._id}`, '[data-testid="unit-owner-operating"]');
    L.check((await p.locator('[data-testid="unit-owner-operating"]').first().getAttribute("class")).includes("log-chip--live"), "unit page: chip pulses on a job");
    const vj = p.locator('[data-testid="unit-view-job"]').first();
    L.check((await vj.count()) && (await vj.getAttribute("href")) === `/logistics/owner/job/${job}`, "unit page: 'View job' opens the owner job", await vj.getAttribute("href").catch(() => ""));
    L.check((await vj.getAttribute("class")).includes("log-unit-op__btn--job"), "'View job' is a solid button");
    L.check(!(await p.locator('[data-testid="stop-using-unit"]').count()), "on a job: no Stop using");
    await L.shot(o, "s45-unit-on-job");
    for (const [path, label] of [["/logistics/owner/fleet", "fleet list"], ["/logistics/owner/availability", "Availability"]]) {
      await L.goto(o, path, '[data-testid="unit-owner-operating"]');
      L.check((await p.locator('[data-testid="unit-view-job"]').count()) > 0, `${label}: 'View job' button`);
    }

    // ───────── 3 Phones ─────────
    L.sec("45 3. Phone (390 px): lists are cards, no sideways scroll; unit Details list");
    const m = await authAs("s45-owner-phone", owner, { mobile: true });
    for (const [path, sel, label] of [
      ["/logistics/owner/fleet", ".log-fleet-table", "My Vehicles"],
      ["/logistics/owner/operators", "table", "Operators"],
      ["/logistics/owner/availability", "table", "Availability"],
      ["/logistics/owner/equipment", "table", "Equipment"],
    ]) {
      await L.goto(m, path);
      await m.page.waitForTimeout(1500);
      L.check(await noSideScroll(m.page), `${label}: no sideways scroll`);
      const card = await firstRowIsCard(m.page, sel);
      L.check(card !== false, `${label}: rows shown as cards${card === null ? " (no rows)" : ""}`);
    }
    await L.shot(m, "s45-phone-operators");
    await L.goto(m, `/logistics/owner/fleet/${T2._id}`, ".log-detail-grid");
    const det = await m.page.evaluate(() => {
      const it = document.querySelector(".log-detail-grid .log-detail-item");
      const lab = it?.querySelector(".log-fl")?.getBoundingClientRect();
      const val = it?.querySelector("strong")?.getBoundingClientRect();
      return lab && val ? { sameLine: Math.abs(lab.top - val.top) < 12, valueRight: val.left > lab.left } : null;
    });
    L.check(det?.sameLine && det?.valueRight, "unit Details: label left, value right on one line", det);
    L.check(await noSideScroll(m.page), "unit page: no sideways scroll");
    await m.page.locator(".log-detail-grid").first().scrollIntoViewIfNeeded();
    await L.shot(m, "s45-phone-details");

    // ───────── 4 Add form ─────────
    L.sec("45 4. Add equipment form (truck)");
    await L.goto(o, "/logistics/owner/fleet/add", "form.log-fleet-form");
    const form = p.locator("form.log-fleet-form");
    const txt = await form.innerText();
    L.check(!/Needs operator/i.test(txt) && !/Operators needed/i.test(txt), "no 'Needs operator' / 'Operators needed'");
    L.check(!(await form.locator('[data-testid="operating-range"]').count()) && !/Operating range/i.test(txt), "no Operating range on Add");
    L.check(await form.locator('[data-testid="operated-by-self"] input').isChecked(), "'I operate it myself' selected by default");
    L.check(!(await form.locator('[data-testid="operated-by-invite"]').count()), "other choices hidden at first");
    await form.locator('[data-testid="operated-by-more"]').click();
    L.check((await form.locator('[data-testid="operated-by-invite"]').count()) && (await form.locator('[data-testid="operated-by-later"]').count()) && (await form.locator('[data-testid="operated-by-existing"]').count()), "'Someone else will operate it' opens Invite / One of my operators / Decide later");
    L.check((await L.docRow(p, "Road licence").count()) === 1, "truck documents: Road licence (ZINARA)");
    for (const t of ["Roadworthy", "Insurance", "Ownership"]) L.check((await L.docRow(p, t).count()) === 0, `truck documents: no ${t} on Add`);
    const carriage = await p.evaluate(() => {
      const els = [...document.querySelectorAll(".log-carriage-row input")].map((e) => Math.round(e.getBoundingClientRect().top));
      return els.length === 3 ? new Set(els).size === 1 : null;
    });
    L.check(carriage === true, "carriage length / width / height on one row", carriage);
    await L.shot(o, "s45-add-form");
    await L.goto(m, "/logistics/owner/fleet/add", "form.log-fleet-form");
    await m.page.waitForTimeout(1000);
    L.check(!(await m.page.locator(".log-fleet-list--under-form").isVisible().catch(() => false)), "phone: no fleet list under the Add form");
    L.check(await noSideScroll(m.page), "phone Add form: no sideways scroll");
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s45-crash").catch(() => {});
  }
  F.pageChecks(actors);
  await L.done();
})();
