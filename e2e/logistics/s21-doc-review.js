/* Stage 21 — document review (v2.7.61): client demo A (owner registers, one document rejected, replaces
   it, approved); admin zoom, reason picker, per-photo verify, face row, History popup, audit trail;
   owner one-tap replace, date-only change; optional vs compulsory blocking; truck without roadworthy
   hidden and the owner told why. Needs the admin dev server (s12 header) and state.json RUN. */
const L = require("./lib");
const F = require("./fleet-helpers");
const DOCS = require("./docs");
const { OID } = F;

(async () => {
  const st = L.loadState();
  const RUN = st.RUN || "run";
  const C = L.cast(RUN);
  const pDemo = C.slot("owner", "s21", 0);
  const pOwner = C.slot("owner", "s21", 1);
  const pOp = C.slot("operator", "s21", 0);
  const d = await L.db();
  const actors = [];
  const A = async (name, user) => { const a = await L.actor(name); actors.push(a); if (user) await L.seedAuth(a, { token: user.token, user }); return a; };
  const unit = (id) => d.collection("logistics_assets").findOne({ _id: OID(id) });
  const user = (id) => d.collection("users").findOne({ _id: OID(id) });
  const docOf = (holder, type) => (holder.documents || holder.logistics_documents || []).find((x) => x.type === type);
  let a;
  try {
    await F.resetPeople([pDemo.email, pOwner.email, pOp.email]);
    a = await F.adminActor();
    actors.push(a);
    const adminTok = await L.adminToken();
    const review = (body) => L.api("POST", "/admin/logistics/documents/review", { token: adminTok, body });
    const customer = await L.makeCustomer(`cust.s21.${RUN}`);

    // ── Client demo A
    L.sec("21a. Client demo A: owner registers (UI), one document rejected, replaces it, approved");
    const o1 = await A("demo-owner");
    const p = o1.page;
    await L.goto(o1, "/sign-up?role=logistics", "form");
    await p.getByRole("button", { name: "Equipment Owner" }).click();
    await p.fill("#full_name", pDemo.name);
    await p.fill("#company_name", pDemo.company);
    await p.fill("#email", pDemo.email);
    await L.typePhone(p.locator("#phone"), C.CC, pDemo.phone);
    await p.fill('input[name="password"]', "Passw0rd!");
    await p.fill('input[name="confirmPassword"]', "Passw0rd!");
    await p.check('input[name="terms"]');
    await L.fillSignupBusinessDocs(p, pDemo);
    await p.locator('form button[type="submit"]').click();
    await p.getByText("Email", { exact: true }).first().click({ timeout: 10000 });
    await p.locator(".modal button", { hasText: /next|continue|send/i }).last().click();
    await p.waitForURL(/otp/i, { timeout: 15000 });
    const demoRow = await d.collection("users").findOne({ email: pDemo.email });
    L.check(demoRow?.logistics_approval?.status === "pending", "new company is Pending");
    const otp = String(demoRow.email_otp);
    await p.locator(".set-otp input").nth(otp.length - 1).waitFor({ timeout: 15000 });
    for (let i = 0; i < otp.length; i++) await p.locator(".set-otp input").nth(i).fill(otp[i]);
    await p.locator('button[type="submit"]', { hasText: /verify/i }).click();
    await p.waitForURL(/\/logistics\/owner/, { timeout: 20000 });
    L.check(true, "owner registered through the browser");
    const demo = { _id: String(demoRow._id), token: await p.evaluate(() => localStorage.getItem("token")) };
    const t21a = F.nowIso();
    await a.adminGoto(`/logistics-owner/${demo._id}`, ".log-biz-docs-card");
    const biz = a.page.locator(".log-biz-docs-card");
    await biz.locator('.log-doc-row[data-doc-type="business_registration"] button.log-doc-verify').first().click();
    await a.page.waitForTimeout(1200);
    await biz.locator('.log-doc-row[data-doc-type="owner_id"] button.log-doc-reject').first().click();
    await a.page.waitForSelector(".modal.log-reason-modal", { timeout: 5000 });
    await a.page.locator(".log-reason-picker").selectOption("unreadable");
    await a.page.fill("textarea.log-reason-input", "ID photo is blurred");
    await a.page.locator("button.log-reason-submit").click();
    await a.page.waitForTimeout(1500);
    let u = await user(demo._id);
    const rejectedId = u.logistics_business_documents.find((x) => x.type === "owner_id");
    L.check(rejectedId.review?.status === "rejected" && rejectedId.review?.reason_code === "unreadable" && /blurred/.test(rejectedId.review?.reason), "owner ID rejected with reason_code + note", rejectedId.review);
    L.check(await a.page.locator("button.log-approve-btn").isDisabled(), "Approve is disabled while a required document is rejected");
    await new Promise((ok) => setTimeout(ok, 1200));
    const dr = F.waTo(t21a, pDemo.phone).filter((m) => m.ok && m.template === "doc_review");
    L.check(dr.some((m) => /ID/i.test(JSON.stringify(m.variables)) && /blurred/.test(JSON.stringify(m.variables))), "doc_review WhatsApp names the document and reason (essential)", F.waTo(t21a, pDemo.phone).map((m) => m.template));
    const note = await d.collection(" notifications").findOne({ receiver_id: OID(demo._id), "data.business_doc": true }) ||
      await d.collection(" notifications").findOne({ receiver_id: OID(demo._id), "meta.business_doc": true }) ||
      await d.collection(" notifications").findOne({ receiver_id: OID(demo._id), business_doc: true });
    L.check(!!note, "notification carries business_doc:true", note);
    await L.goto(o1, "/logistics/owner/verification?doc=owner_id", '[data-doc-anchor="owner_id"]');
    const row = p.locator('.log-bizdoc[data-type="owner_id"]');
    L.check(/blurred/.test(await row.innerText()), "owner sees the rejection reason");
    await p.waitForFunction(() => document.querySelector('[data-doc-anchor="owner_id"]')?.classList.contains("is-doc-highlight"), null, { timeout: 8000 }).catch(() => {});
    L.check(await row.evaluate((el) => el.classList.contains("is-doc-highlight")), "deep link highlights the document");
    await L.shot(o1, "s21-demo-rejected");
    const fDemo = await L.businessDocFiles(pDemo);
    // 23 Nov: no expiry field when the kind is a national ID
    const idExp = row.locator('input[name="owner_id_expires"]');
    if (await idExp.count()) await L.setDateInput(p, idExp, L.docExpiryYmd());
    await row.locator('input[type=file][name="owner_id"]').setInputFiles(fDemo.owner_id);
    await p.waitForFunction(() => document.querySelector('.log-bizdoc[data-type="owner_id"]')?.dataset.status === "pending", null, { timeout: 15000 }).catch(() => {});
    L.check((await row.getAttribute("data-status")) === "pending", "replaced owner ID goes back to Pending", await row.getAttribute("data-status"));
    u = await user(demo._id);
    L.check(u.logistics_business_documents.find((x) => x.type === "business_registration")?.review?.status === "verified", "the other document stays Verified");
    await a.adminGoto(`/logistics-owner/${demo._id}`, ".log-biz-docs-card");
    await a.page.waitForTimeout(600);
    await biz.locator('.log-doc-row[data-doc-type="owner_id"] button.log-doc-verify').first().click();
    await a.page.waitForTimeout(1200);
    L.check(!(await a.page.locator("button.log-approve-btn").isDisabled()), "Approve enabled again");
    await a.page.locator("button.log-approve-btn").click();
    await a.page.locator(".modal .btn-fill, .modal button", { hasText: /^Yes/ }).first().click();
    await a.page.waitForTimeout(1500);
    u = await user(demo._id);
    L.check(u.logistics_approval?.status === "approved", "company approved", u.logistics_approval);
    await a.page.waitForTimeout(800);
    const bizAudit = await L.api("GET", `/admin/logistics/doc-audit?subject=business&id=${demo._id}`, { token: adminTok });
    const rowsB = bizAudit?.data?.rows || bizAudit?.data?.data || [];
    // Approval decides the documents still waiting, each with its own row; the others already have theirs
    // 30 Nov 2026: sign-up shows only the required papers (tax is on Edit profile), so a tax row
    // exists only if one was uploaded; approval never re-decides papers that already have a decision
    if ((u.logistics_business_documents || []).some((x) => x.type === "tax")) {
      L.check(rowsB.some((r) => r.doc_type === "tax" && r.source === "company_approval" && r.decision === "verified"), "approval wrote an audit row for the document still waiting (tax)", rowsB.map((r) => [r.doc_type, r.source, r.decision]));
    } else {
      L.check(!rowsB.some((r) => r.source === "company_approval" && ["owner_id", "business_registration"].includes(r.doc_type)), "approval adds no second row for papers already decided", rowsB.map((r) => [r.doc_type, r.source, r.decision]));
    }
    L.check(u.logistics_business_documents.every((x) => rowsB.some((r) => r.doc_type === x.type)), "every business document has its history", rowsB.map((r) => r.doc_type));
    L.check(rowsB.some((r) => r.doc_type === "owner_id" && r.decision === "rejected" && r.reason_code === "unreadable" && r.source === "admin"), "audit keeps the earlier rejection");
    await L.goto(o1, "/logistics/owner", null);
    await o1.page.waitForTimeout(1200);
    L.check((await o1.page.locator(".log-approval-banner").count()) === 0 || !/waiting/i.test(await o1.page.locator(".log-approval-banner").first().innerText().catch(() => "")), "owner no longer sees 'waiting for approval'");

    // ── Unit + admin
    L.sec("21b. Admin: reason picker, History popup, audit trail (UI + API)");
    const owner = await F.makeOwner(pOwner);
    const o = await A("owner", owner);
    const uT = C.unit("truck", 210);
    const T = await F.makeUnit(owner, uT, { docs: { rego: 8, roadworthy: 8, insurance: 8 }, verify: false });
    const op = await F.makeOperator(owner, pOp, { assets: [T._id], verify: false, face: 1 });
    // operator needs a stored face photo for the review row
    const faceRel = `/logistics/operators/${require("path").basename(DOCS.face(1))}`;
    {
      const fs = require("fs"); const path = require("path");
      const dest = path.join(F.BACKEND, "public", faceRel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(DOCS.face(1), dest);
      await d.collection("users").updateOne({ _id: OID(op._id) }, { $set: { profile_image: faceRel } });
    }
    await a.adminGoto(`/logistics-owner/${owner._id}`);
    await a.page.locator(".over-view-btn button", { hasText: "Equipment" }).click();
    const insRow = a.page.locator('.log-doc-row[data-doc-type="insurance"]').first();
    await insRow.waitFor({ timeout: 10000 });
    await insRow.locator("button.log-doc-reject").click();
    await a.page.waitForSelector(".modal.log-reason-modal", { timeout: 5000 });
    const opts = await a.page.locator(".log-reason-picker option").allInnerTexts();
    L.check(["Unreadable", "Expired", "Wrong document", "Other"].every((x) => opts.includes(x)) && opts.some((x) => /match plate/i.test(x)), "picker offers the five reasons", opts);
    L.check(await a.page.locator("button.log-reason-submit").isDisabled(), "Reject disabled with no reason");
    await a.page.locator(".log-reason-picker").selectOption("other");
    L.check(await a.page.locator("button.log-reason-submit").isDisabled(), "'Other' needs a note");
    await a.page.fill("textarea.log-reason-input", "Cover note, not the policy");
    L.check(!(await a.page.locator("button.log-reason-submit").isDisabled()), "note entered: Reject enabled");
    await L.shot(a, "s21-reason-picker");
    await a.page.locator("button.log-reason-submit").click();
    await a.page.waitForTimeout(1500);
    let t = await unit(T._id);
    L.check(docOf(t, "insurance").review?.status === "rejected" && docOf(t, "insurance").review?.reason_code === "other" && /Cover note/.test(docOf(t, "insurance").review?.reason), "stored reason_code=other + note", docOf(t, "insurance").review);
    L.check(!!docOf(t, "insurance").review?.by_name || !!docOf(t, "insurance").review?.at, "stored who / when");
    let r = await review({ subject: "asset", id: T._id, doc_id: String(docOf(t, "rego")._id), status: "rejected", reason_code: "nonsense" });
    L.check(r?.success === false && r?.data?.code === "REASON_REQUIRED", "API: bad reason_code → REASON_REQUIRED", r);
    r = await review({ subject: "asset", id: T._id, doc_id: String(docOf(t, "rego")._id), status: "rejected", reason_code: "other" });
    L.check(r?.success === false && r?.data?.code === "REASON_REQUIRED", "API: other without a note → REASON_REQUIRED", r);
    r = await review({ subject: "asset", id: T._id, doc_id: String(docOf(t, "rego")._id), status: "rejected" });
    L.check(r?.success === false, "API: no reason → refused", r?.message);
    // History popup
    await insRow.locator("button.log-doc-history").click();
    await a.page.waitForSelector(".log-doc-history-table", { timeout: 8000 });
    const hist = await a.page.locator(".log-doc-history-table").innerText();
    L.check(/rejected/i.test(hist) && /Cover note/.test(hist), "History popup shows the decision and reason", hist.slice(0, 200));
    await L.shot(a, "s21-history");
    await a.page.locator(".log-doc-history-modal .btn-close, .log-doc-history-modal button", { hasText: /close|×/i }).first().click().catch(() => a.page.keyboard.press("Escape"));
    await a.page.waitForTimeout(400);
    r = await L.api("GET", `/admin/logistics/doc-audit?subject=asset&id=${T._id}&doc_type=insurance`, { token: adminTok });
    const insAudit = r?.data?.rows || [];
    L.check(insAudit.some((x) => x.decision === "rejected" && x.reason_code === "other" && x.by_name && x.at && x.file_url && x.source === "admin"), "doc-audit row: who, when, decision, reason, file, source", insAudit[0]);
    // Append-only: nothing edits the collection
    const beforeCount = await d.collection("logisticsdocaudits").countDocuments({ subject_id: OID(T._id) }).catch(() => null);

    L.sec("21c. Zoom and pan in the image viewer");
    const openUnit = async () => { await a.page.locator("p", { hasText: uT.name }).first().click(); await a.page.waitForSelector(".log-photo-review", { timeout: 10000 }); };
    await openUnit();
    const photoCell = a.page.locator(".log-photo-review").first();
    await photoCell.waitFor({ timeout: 10000 });
    await photoCell.locator("img, .log-photo-review__img").first().click();
    await a.page.waitForSelector(".log-lightbox__img", { timeout: 8000 });
    const zoomOf = async () => Number(await a.page.locator(".log-lightbox__zoom-reset").getAttribute("data-zoom"));
    const z0 = await zoomOf();
    L.check(z0 === 1, "starts at 100%", z0);
    L.check(await a.page.locator(".log-lightbox__zoom-out").isDisabled(), "can't zoom out below 100%");
    const box0 = await a.page.locator(".log-lightbox__img").boundingBox();
    await a.page.locator(".log-lightbox__zoom-in").click();
    await a.page.locator(".log-lightbox__zoom-in").click();
    const z1 = await zoomOf();
    L.check(z1 > z0, "zoom in", z1);
    await a.page.waitForTimeout(350);
    const box1 = await a.page.locator(".log-lightbox__img").boundingBox();
    L.check(box1.width > box0.width, "image really grows", { box0, box1 });
    await a.page.mouse.move(box1.x + box1.width / 2, box1.y + box1.height / 2);
    await a.page.mouse.down();
    await a.page.mouse.move(box1.x + box1.width / 2 + 60, box1.y + box1.height / 2 + 30, { steps: 5 });
    await a.page.mouse.up();
    await a.page.waitForTimeout(200);
    const box2 = await a.page.locator(".log-lightbox__img").boundingBox();
    L.check(Math.abs(box2.x - box1.x) > 5 || Math.abs(box2.y - box1.y) > 5, "dragging pans the zoomed image", { box1, box2 });
    await L.shot(a, "s21-zoomed");
    await a.page.locator(".log-lightbox__zoom-out").click();
    L.check((await zoomOf()) < z1, "zoom out");
    await a.page.locator(".log-lightbox__zoom-reset").click();
    L.check((await zoomOf()) === 1, "reset returns to 100%");
    await a.page.locator(".log-lightbox__close").click();
    await a.page.waitForTimeout(300);

    L.sec("21d. Per-photo verify and reject; customers don't see rejected photos");
    t = await unit(T._id);
    const [ph1, ph2] = t.photos;
    await a.page.locator(`.log-photo-review[data-photo-url="${ph1}"] .log-photo-verify`).click();
    await a.page.waitForTimeout(1000);
    t = await unit(T._id);
    L.check((t.photo_reviews || []).find((x) => x.url === ph1)?.status === "verified", "photo 1 verified", t.photo_reviews);
    L.check(Array.isArray(t.photos) && typeof t.photos[0] === "string" && t.photos.length === 2, "photos stays a plain string list");
    await a.page.locator(`.log-photo-review[data-photo-url="${ph2}"] .log-photo-reject`).click();
    await a.page.waitForSelector(".modal.log-reason-modal", { timeout: 5000 });
    await a.page.locator(".log-reason-picker").selectOption("wrong_document");
    await a.page.locator("button.log-reason-submit").click();
    await a.page.waitForTimeout(1200);
    t = await unit(T._id);
    L.check((t.photo_reviews || []).find((x) => x.url === ph2)?.status === "rejected", "photo 2 rejected");
    await a.page.locator(`.log-photo-review[data-photo-url="${ph2}"] button.log-doc-history`).click();
    await a.page.waitForSelector(".log-doc-history-table", { timeout: 8000 });
    L.check(/rejected/i.test(await a.page.locator(".log-doc-history-table").innerText()), "photo history popup (doc_type=photo)");
    await a.page.keyboard.press("Escape");
    await a.page.locator(".log-doc-history-modal button", { hasText: /close/i }).first().click().catch(() => {});
    await a.page.waitForTimeout(400);
    r = await L.api("GET", `/admin/logistics/doc-audit?subject=photo&id=${T._id}&doc_type=photo`, { token: adminTok });
    L.check((r?.data?.rows || []).some((x) => x.decision === "rejected" && x.file_url), "doc-audit subject=photo doc_type=photo returns rows", r?.data?.rows?.length);
    const pub = (await L.api("GET", `/logistics/asset/${T._id}`, { token: customer.token }))?.data?.asset;
    L.check((pub?.photos || []).length === 1 && !JSON.stringify(pub.photos).includes(ph2), "customer response leaves out the rejected photo", pub?.photos);
    L.check(!pub?.photo_reviews, "customer response has no review data");
    await L.goto(o, `/logistics/owner/fleet/${T._id}`, ".log-detail-item");
    await o.page.waitForSelector('[data-testid="photos-rejected"]', { timeout: 8000 }).catch(() => {});
    L.check(await o.page.locator('[data-testid="photos-rejected"]').count(), "owner told a photo was rejected");
    r = await review({ subject: "photo", asset_id: T._id, url: ph1, status: "rejected", reason_code: "unreadable" });
    L.check(r?.data?.photos_all_rejected === true, "all photos rejected flagged", r?.data);
    r = await review({ subject: "photo", asset_id: T._id, url: ph1, status: "verified" });
    L.check(r?.data?.photos_all_rejected === false, "verifying one lifts it", r?.data);

    L.sec("21e. Operator face photo: row, verify, reject, history");
    await a.adminGoto(`/logistics-owner/${owner._id}`);
    await a.page.locator(".over-view-btn button", { hasText: "Operators" }).click();
    const face = a.page.locator('.log-face-row[data-doc-type="face_photo"]').first();
    await face.waitFor({ timeout: 10000 });
    await face.locator("button.log-doc-reject").click();
    await a.page.waitForSelector(".modal.log-reason-modal", { timeout: 5000 });
    await a.page.locator(".log-reason-picker").selectOption("details_mismatch");
    await a.page.locator("button.log-reason-submit").click();
    await a.page.waitForTimeout(1200);
    let opU = await user(op._id);
    L.check((opU.logistics_face_review?.status || opU.face_review?.status) === "rejected", "face photo rejected", opU.logistics_face_review);
    await face.locator("button.log-doc-history").click();
    await a.page.waitForSelector(".log-doc-history-table", { timeout: 8000 });
    L.check(/rejected/i.test(await a.page.locator(".log-doc-history-table").innerText()), "face history popup");
    await a.page.keyboard.press("Escape");
    await a.page.locator(".log-doc-history-modal button", { hasText: /close/i }).first().click().catch(() => {});
    await a.page.waitForTimeout(300);
    r = await L.api("GET", `/admin/logistics/doc-audit?subject=face_photo&id=${op._id}`, { token: adminTok });
    L.check((r?.data?.rows || []).some((x) => x.decision === "rejected"), "doc-audit subject=face_photo returns rows", r?.data);
    await face.locator("button.log-doc-verify").click();
    await a.page.waitForTimeout(1000);
    opU = await user(op._id);
    L.check(opU.logistics_face_review?.status === "verified", "face photo verified");
    await L.shot(a, "s21-face-row");

    // ── Replace
    L.sec("21f. Owner: one-tap replace on the rejected document (UI); other documents untouched");
    t = await unit(T._id);
    const regoBefore = JSON.stringify(docOf(t, "rego"));
    const rwBefore = JSON.stringify(docOf(t, "roadworthy"));
    const insUrlBefore = docOf(t, "insurance").url;
    await L.goto(o, `/logistics/owner/fleet/${T._id}?doc=insurance`, '[data-doc-anchor="insurance"]');
    await o.page.waitForFunction(() => document.querySelector('[data-doc-anchor="insurance"]')?.classList.contains("is-doc-highlight"), null, { timeout: 8000 }).catch(() => {});
    L.check(await o.page.locator('[data-doc-anchor="insurance"]').evaluate((el) => el.classList.contains("is-doc-highlight")), "?doc=insurance scrolls to and highlights the row (.is-doc-highlight)");
    const noteRow = await d.collection(" notifications").findOne({ receiver_id: OID(owner._id), $or: [{ "data.doc_type": "insurance" }, { "meta.doc_type": "insurance" }, { doc_type: "insurance" }] });
    L.check(!!noteRow, "rejection notice carries doc_type (and asset_id) for that link", noteRow && Object.keys(noteRow));
    const replaceBtn = o.page.locator('[data-testid="doc-replace"][data-doc-type="insurance"]');
    L.check(await replaceBtn.count(), "'Replace document' on the rejected insurance");
    L.check((await o.page.locator('[data-testid="doc-replace"][data-doc-type="rego"]').count()) === 0, "no Replace on a pending, fine document");
    const newIns = await L.docFile("insurance", { owner: owner.company, plate: uT.plate, make: uT.make, model: uT.model, year: uT.year, kind: "vehicle", expires: DOCS.addMonths(12) });
    await replaceBtn.locator("input[type=file]").setInputFiles(newIns);
    await o.page.waitForSelector('[data-testid="doc-replace-confirm"]', { timeout: 5000 });
    L.check(await o.page.locator('[data-testid="doc-replace-upload"]').isDisabled(), "Upload waits for the new expiry date");
    await L.pickDate(o.page, o.page.locator('[data-testid="doc-replace-confirm"] input').first(), 12);
    await o.page.locator('[data-testid="doc-replace-upload"]').click();
    L.check(await L.waitText(o, /Document replaced/), "toast: replaced");
    await o.page.waitForTimeout(800);
    t = await unit(T._id);
    L.check(docOf(t, "insurance").review?.status === "pending" && docOf(t, "insurance").url !== insUrlBefore, "new file, back to Pending", docOf(t, "insurance").review);
    L.check(JSON.stringify(docOf(t, "rego")) === regoBefore && JSON.stringify(docOf(t, "roadworthy")) === rwBefore, "the other documents are untouched (documents + document_types)");
    r = await L.api("GET", `/admin/logistics/doc-audit?subject=asset&id=${T._id}&doc_type=insurance`, { token: adminTok });
    L.check((r?.data?.rows || []).some((x) => x.source === "owner_replace" && x.decision === "pending"), "audit: owner_replace row", (r?.data?.rows || []).map((x) => [x.source, x.decision]));

    L.sec("21g. Date-only change keeps a rejected document Rejected");
    t = await unit(T._id);
    r = await review({ subject: "asset", id: T._id, doc_id: String(docOf(t, "insurance")._id), status: "rejected", reason_code: "expired" });
    const future = F.ymd(Date.now() + 400 * F.DAY);
    r = await L.apiForm("PATCH", `/logistics/asset/${T._id}`, { token: owner.token, body: { document_expiry_updates: JSON.stringify([{ type: "insurance", expires: future }]) } });
    L.check(r?.success !== false, "date saved", r?.message);
    t = await unit(T._id);
    L.check(docOf(t, "insurance").review?.status === "rejected", "unit document stays Rejected", docOf(t, "insurance").review);
    r = await L.api("GET", `/admin/logistics/doc-audit?subject=asset&id=${T._id}&doc_type=insurance`, { token: adminTok });
    L.check((r?.data?.rows || []).some((x) => x.source === "date_change"), "audit: date_change row", (r?.data?.rows || []).map((x) => x.source));
    // Same for an operator document
    opU = await user(op._id);
    const licId = docOf(opU, "licence")?._id;
    await review({ subject: "operator", id: op._id, doc_id: String(licId), status: "rejected", reason_code: "unreadable" });
    r = await L.apiForm("PATCH", `/logistics/sub-user/${op._id}`, { token: owner.token, body: { doc_licence_expires: future } });
    opU = await user(op._id);
    L.check(docOf(opU, "licence").review?.status === "rejected", "operator licence stays Rejected after a date-only change", docOf(opU, "licence").review);

    // ── Blocking rules
    L.sec("21h. Operator: replace rejected licence, one file only (UI)");
    await L.goto(o, `/logistics/owner/operators?operator=${op._id}&doc=licence`);
    const opReplace = o.page.locator('[data-testid="doc-replace"][data-doc-type="licence"]');
    await opReplace.waitFor({ timeout: 15000 });
    await o.page.waitForFunction(() => document.querySelector('[data-doc-anchor="licence"]')?.classList.contains("is-doc-highlight"), null, { timeout: 8000 }).catch(() => {});
    L.check(await o.page.locator('[data-doc-anchor="licence"]').first().evaluate((el) => el.classList.contains("is-doc-highlight")).catch(() => false), "?operator=&doc=licence opens the form at the document, highlighted");
    await opReplace.locator("input[type=file]").setInputFiles(await L.docFile("licence", { holder: op.name, face: DOCS.face(1), expires: DOCS.addMonths(12), kind: "vehicle" }));
    await o.page.waitForSelector('[data-testid="doc-replace-confirm"]', { timeout: 5000 });
    await L.pickLicenceCategory(o.page.locator('[data-testid="doc-replace-confirm"]'), "commercial");
    await L.pickDate(o.page, o.page.locator('[data-testid="doc-replace-confirm"] input').first(), 12);
    await o.page.locator('[data-testid="doc-replace-upload"]').click();
    L.check(await L.waitText(o, /Document replaced/), "operator licence replaced from the form (documents + document_types)");
    await o.page.waitForTimeout(800);
    opU = await user(op._id);
    L.check(docOf(opU, "licence").review?.status === "pending" && (opU.logistics_documents || []).filter((x) => x.type === "licence").length === 1, "licence back to Pending, not duplicated", (opU.logistics_documents || []).map((x) => [x.type, x.review?.status]));
    r = await F.goLive(op, T._id);
    L.check(r?.success === false && r?.data?.code === "DOC_PENDING_CHECK" && /licen[cs]e/i.test(r?.message || ""), "v2.7.68: a replaced licence waiting for Simba's check stops the operator", r);
    await L.verifyDocs("operator", op._id);
    // Optional medical rejected: warns, doesn't block
    await L.apiForm("PATCH", `/logistics/sub-user/${op._id}`, { token: owner.token, body: { document_types: ["medical"], document_expires: [future], document_names: ["medical.pdf"] }, files: [["documents", await L.docFile("medical", { holder: op.name, expires: DOCS.addMonths(12) })]] });
    opU = await user(op._id);
    await review({ subject: "operator", id: op._id, doc_id: String(docOf(opU, "medical")._id), status: "rejected", reason_code: "unreadable" });
    // 24 Nov 2026 (unit papers gate): the truck's ZINARA must be verified before anyone goes live on it
    await L.verifyDocs("asset", T._id, { only: ["rego"] });
    r = await F.goLive(op, T._id);
    L.check(r?.success !== false, "rejected optional medical doesn't stop the operator", r);

    L.sec("21i. Optional vs compulsory: only ZINARA blocks a truck");
    const listed = async () => {
      const s = await L.searchAll("/logistics/assets/search?kind=vehicle&limit=300", { token: customer.token });
      return (s?.data?.data || []).some((x) => String(x.asset_id || x._id) === T._id);
    };
    await L.verifyDocs("asset", T._id, { only: ["rego", "roadworthy"] });
    t = await unit(T._id);
    L.check(docOf(t, "insurance").review?.status === "rejected", "insurance stays rejected");
    L.check(await listed(), "rejected insurance (optional): truck still shown to customers");
    let cv = (await L.api("GET", `/logistics/asset/${T._id}`, { token: customer.token }))?.data?.asset?.availability;
    L.check(cv?.bookable === true, "and bookable", cv);
    let own = (await L.api("GET", `/logistics/asset/${T._id}`, { token: owner.token }))?.data;
    const insFlags = (own?.asset?.documents || []).find((x) => x.type === "insurance");
    L.check(insFlags?.required === false && insFlags?.blocking === false && /doesn't stop work/.test(insFlags?.warning || ""), "doc row: required=false, blocking=false, warning", insFlags && { r: insFlags.required, b: insFlags.blocking, w: insFlags.warning });
    await L.goto(o, `/logistics/owner/fleet/${T._id}`, '[data-doc-anchor="insurance"]');
    L.check(/doesn't stop work/.test(await o.page.locator('[data-doc-anchor="insurance"] [data-testid="doc-warning"]').innerText().catch(() => "")), "owner sees the warning, not a block");
    await L.shot(o, "s21-doc-warning");
    await a.adminGoto(`/logistics-owner/${owner._id}`);
    await a.page.locator(".over-view-btn button", { hasText: "Equipment" }).click();
    await a.page.waitForTimeout(600);
    L.check(await a.page.locator('.log-doc-row[data-doc-type="insurance"] .log-doc-warning').count(), "admin row shows the warning (.log-doc-warning)");
    // Expired optional document
    {
      const docs0 = t.documents;
      await d.collection("logistics_assets").updateOne({ _id: t._id }, { $set: { documents: docs0.map((x) => (x.type === "insurance" ? { ...x, expires: new Date(Date.now() - 2 * F.DAY), review: { status: "verified" } } : x)) } });
      L.check(await listed(), "expired insurance (optional): still shown");
      // Rejected ZINARA blocks
      await d.collection("logistics_assets").updateOne({ _id: t._id }, { $set: { documents: docs0.map((x) => (x.type === "rego" ? { ...x, review: { status: "rejected", reason: "blurry" } } : x)) } });
      L.check(!(await listed()), "rejected ZINARA: truck hidden");
      own = (await L.api("GET", `/logistics/asset/${T._id}`, { token: owner.token }))?.data;
      const reg = (own?.asset?.documents || []).find((x) => x.type === "rego");
      L.check(reg?.required === true && reg?.blocking === true, "doc row: required + blocking", reg && { r: reg.required, b: reg.blocking });
      await d.collection("logistics_assets").updateOne({ _id: t._id }, { $set: { documents: docs0.map((x) => (x.type === "roadworthy" ? { ...x, expires: new Date(Date.now() - 2 * F.DAY) } : x)) } });
      L.check(await listed(), "v2.7.66: expired roadworthy only warns, still listed");
      await d.collection("logistics_assets").updateOne({ _id: t._id }, { $set: { documents: docs0.map((x) => (x.type === "roadworthy" ? { ...x, review: { status: "pending" } } : x)) } });
      L.check(await listed(), "v2.7.66: roadworthy waiting for the check, still listed");
      await d.collection("logistics_assets").updateOne({ _id: t._id }, { $set: { documents: docs0 } });
      L.check(await listed(), "back to all compulsory verified: listed");
      // Every photo rejected stops the unit, whatever its documents say
      const adminRev = (url, status) => review({ subject: "photo", asset_id: T._id, url, status, ...(status === "rejected" ? { reason_code: "unreadable" } : {}) });
      await adminRev(t.photos[0], "rejected");
      await adminRev(t.photos[1], "rejected");
      L.check(!(await listed()), "every photo rejected: truck hidden");
      // 2 Dec 2026: rejecting the last photo takes the operator offline at once
      L.check((await user(op._id))?.logistics_availability?.state === "offline", "…and the operator live on it went offline straight away");
      own = (await L.api("GET", `/logistics/asset/${T._id}`, { token: owner.token }))?.data;
      L.check(own?.document_compliance?.block?.code === "PHOTOS_REJECTED", "block PHOTOS_REJECTED tells the owner why", own?.document_compliance?.block);
      await adminRev(t.photos[0], "verified");
      r = await F.goLive(op, T._id);
      L.check(r?.success !== false, "one photo fine again: operator can go live", r?.message);
      L.check(await listed(), "one photo fine again: listed");
    }
    await F.goOffline(op);

    L.sec("21j. Truck without roadworthy: saves and is shown (optional, v2.7.66; Add truck UI)");
    const uR = C.unit("truck", 211);
    const docInfo = { owner: owner.company, holder: owner.name, plate: uR.plate, make: uR.make, model: uR.model, year: uR.year, kind: "vehicle", expires: DOCS.addMonths(6) };
    await L.goto(o, "/logistics/owner/fleet/add", "form.log-fleet-form");
    const op2 = o.page;
    await L.chooseOperatedBy(op2, "later");
    await op2.fill('input[placeholder="Truck 1"]', uR.name);
    await op2.fill('input[placeholder="e.g. AEB 1234"]', uR.plate);
    await op2.fill('input[placeholder="15"]', "16").catch(() => {});
    await op2.fill('input[placeholder="Isuzu"]', uR.make);
    await op2.fill('input[placeholder="FVZ"]', uR.model);
    await op2.fill('input[placeholder="2019"]', uR.year);
    await op2.locator(".log-location-btn").first().click();
    await op2.waitForSelector(".simba-book-loc-modal", { timeout: 10000 });
    await op2.waitForTimeout(3000);
    await op2.locator(".simba-book-loc-modal .btn-primary").click();
    await op2.waitForTimeout(400);
    // 24 Nov 2026 (B36): the Add form asks only for the ZINARA; optional papers go on the truck's page
    L.check((await L.docRow(op2, "Roadworthy").count()) === 0, "Add form: no Roadworthy row (optional, added later)");
    const rgRow = L.docRow(op2, "Road licence").first();
    await rgRow.locator('input[type="file"]').setInputFiles(await L.docFile("rego", docInfo));
    await op2.waitForTimeout(300);
    L.check(/expiry date\s*\*/i.test(await rgRow.innerText()), "expiry * appears once a file is attached");
    await L.pickDate(op2, rgRow.locator(".log-doc-row__expiry input"), 6);
    await L.addUnitPhotos(op2, "form.log-fleet-form", uR.photos);
    await op2.locator('form.log-fleet-form button[type="submit"]').click();
    L.check(await L.waitText(o, /Vehicle added/), "save isn't blocked without roadworthy");
    await op2.waitForTimeout(1000);
    const noRw = await d.collection("logistics_assets").findOne({ registration: uR.plate });
    L.check(!!noRw && !(noRw.documents || []).some((x) => x.type === "roadworthy"), "saved without a roadworthy");
    await L.verifyDocs("asset", noRw._id, { roadworthy: false });
    await L.api("POST", `/logistics/asset/${noRw._id}/assign`, { token: owner.token, body: { sub_user_id: op._id } });
    r = await F.goLive(op, String(noRw._id));
    const s2 = await L.searchAll("/logistics/assets/search?kind=vehicle&limit=300", { token: customer.token });
    L.check((s2?.data?.data || []).some((x) => String(x.asset_id || x._id) === String(noRw._id)), "ZINARA verified, no roadworthy: truck shown to customers");
    cv = (await L.api("GET", `/logistics/asset/${noRw._id}`, { token: customer.token }))?.data?.asset?.availability;
    L.check(cv?.bookable === true, "customer view: bookable without a roadworthy", cv);
    await F.goOffline(op);

    L.sec("21k. Admin: stricter check for a self-operating owner");
    await F.enableSelfOperator(owner, { verify: false, face: 3 });
    await a.adminGoto("/logistics-owners", null);
    await a.page.waitForTimeout(800);
    const search = a.page.locator('input[type="search"], input[placeholder*="Search" i]').first();
    if (await search.count()) { await search.fill(pOwner.email); await a.page.waitForTimeout(1200); }
    L.check(await a.page.locator('[data-testid="stricter-badge"]').count(), "owners list: stricter badge");
    await a.adminGoto(`/logistics-owner/${owner._id}`, '[data-testid="stricter-check"]');
    L.check(await a.page.locator('[data-testid="stricter-badge"]').count(), "profile: stricter badge");
    const cells = a.page.locator(".log-stricter__cell[data-check]");
    L.check((await cells.count()) === 3, "licence, face and owner ID side by side", await cells.count());
    const stat = await cells.evaluateAll((els) => els.map((e) => [e.dataset.check, e.dataset.status]));
    L.check(stat.some(([k, v]) => /licence/i.test(k) && v === "pending") && stat.some(([k, v]) => /face/i.test(k) && v === "pending") && stat.some(([k, v]) => /owner_id/i.test(k) && v === "verified"), "statuses shown", stat);
    await L.shot(a, "s21-stricter");
    const adminOwner = await L.api("GET", `/admin/logistics/owners/${owner._id}`, { token: adminTok });
    const oo = adminOwner?.data?.owner;
    L.check(oo?.self_operator === true && oo?.stricter_check?.licence === "pending", "API: self_operator + stricter_check", oo && { s: oo.self_operator, c: oo.stricter_check });
    r = await review({ subject: "face_photo", id: owner._id, status: "rejected", reason_code: "unreadable" });
    L.check(r?.success !== false, "owner's face photo reviewed like an operator's");
    await F.verifySelfOperator(owner);

    L.sec("21l. Unit status label for admin follows customer_view");
    {
      const au = adminOwner?.data?.units || adminOwner?.data?.owner?.units || [];
      const row0 = au.find((x) => String(x._id) === String(noRw._id));
      L.check(!!row0?.customer_view && row0.customer_view.bookable === false, "admin unit row has customer_view", row0?.customer_view);
    }
  } catch (e) {
    L.check(false, "stage crashed", e.message.split("\n")[0]);
    for (const x of actors) await L.shot(x, "s21-crash");
  }
  F.pageChecks(actors);
  await L.done();
})();
