# Logistics browser E2E (Playwright)

Drives the real web app (headless Chromium) through every logistics flow as
customer, fleet owner, operator, provider and corporate users. `/api` calls are
routed to a separate API on :4099 started with messaging OFF, so no real SMS /
email / WhatsApp is sent. OTPs and invite tokens are read from the DB.
Test users use `@e2e.example.com` emails.

## Run

```bash
# 1. web dev server (https://localhost:3001) — already running via npm start

# 2. test API on :4099 with SendGrid + Twilio mocked (nothing is really sent)
e2e/logistics/start-test-api.sh

# 3. run all stages (from sibmba-tasker-web)
npm run e2e:logistics            # or one stage: see the env block in run-all.sh

# 4. delete test data (from sibmba-tasker-backend)
node scripts/e2e-logistics-v2730.js --cleanup
```

### How email / SMS / WhatsApp are tested without real credentials

`start-test-api.sh` preloads `sibmba-tasker-backend/scripts/e2e/mock-providers.js`
into the test API (`node -r … simbaTasker.js`). It swaps the `@sendgrid/mail` and
`twilio` libraries for a fake that writes every message to `outbox.jsonl`.
Production code is unchanged: on the live server the same calls go to the real
SendGrid / Twilio with the live `.env`.

The fake rejects what the real services would reject: non-E.164 numbers,
WhatsApp without a template, and template variables that don't match
`scripts/logistics-wa-templates.json` (the same file used to create the live
templates). `MOCK_FAIL_TO` forces failures to test the error messages; `MOCK_FAIL_WA_TO` fails only WhatsApp (number not on WhatsApp) to test the invite SMS fallback. s9 reads
OTPs and invite links from the captured messages, never from the database.

### WhatsApp templates on the live server

```bash
cd sibmba-tasker-backend
node scripts/create-logistics-wa-templates.js            # dry run
node scripts/create-logistics-wa-templates.js --create   # create + submit for WhatsApp approval
node scripts/create-logistics-wa-templates.js --status   # prints the .env lines once approved
```

**File uploads:** Chromium hands intercepted requests to Playwright without the bytes of attached files, so `lib.js` sends `FormData` requests from the page straight to a local HTTPS relay that pipes them to the test API (before 19 Oct every upload in these stages reached the API as an empty file). Generated upload fixtures go to `fixtures/gen/` (git-ignored).

Stages share `state.json` (accounts, job ids), so run them in order. Failure
screenshots go to `shots/`.

## Cases

v2.7.50 notes: WhatsApp to owners / operators is paid-plan only — s9 puts its owners on Paid with `L.setPlan(id, "paid")`; s3 checks the Free owner gets **no** WhatsApp; s10 (Free owner) checks the WhatsApp invite option is disabled and the invite goes by email only. Watch it in a real browser: `e2e/logistics/watch-new-features.sh` (headed Chrome + Outbox viewer http://localhost:4098 — `node e2e/logistics/outbox-viewer.js` shows every captured email / WhatsApp / SMS as the user would see it, plus the WhatsApp template catalogue).

v2.7.49 notes: fresh owners in s1 / s9 / s10 are approved through the admin API (`L.approveOwner`); test units upload a Road licence (ZINARA) with a future expiry (it's required now); the test API sets the four job-alert WhatsApp SIDs, `LOGISTICS_PRIORITY_FEE=5` and `LOGISTICS_ROAD_DISTANCE=false`. s3 also checks the quote's saved location, new-quote / trip-step / delivery-code WhatsApps, owner job-update notices and the priority fee (session, Post job label, `price_summary` 280 + 5 = 285, customer page, owner earnings). s6 checks the document rules (expired ZINARA hides, expired insurance doesn't, missing / rejected ZINARA hides, red-plate roadworthy, expiry of today refused).

| Stage | Covers |
|---|---|
| s1-owner-signup | Equipment Owner sign-up, email OTP, owner dashboard, logout + login; v2.7.49: new company starts Pending (banner, `/me` approval, can't take work) → admin approves (`L.approveOwner`, approval email) → banner gone |
| s2-fleet-operator | Add truck, base location picker, document expiry required, fleet list, invite operator with truck, pending invite list, invite activation, auto-assignment |
| s3-job-lifecycle | Operator goes live (GPS), customer hub + search, Weight capped at the chosen Vehicle needed (4 ton → 8 t set to 4, 5000 kg → 4000 kg, no auto-upgrade, smaller sizes hidden, API rejects 5000 kg on 4 ton), dated jobs tomorrow+ (Schedule + equipment hire: today disabled, no Today button, API rejects today), truck too small for the goods (2 t truck on a 5 t job: form hidden + "none can carry"; bigger truck assigned: "switch Using now to …"; API TRUCK_TOO_SMALL with better_assets, no quote saved), post Schedule (corridor) job, operator opportunity + quote, owner view-only, accept, status 1→4, delivery OTP (wrong then right), review, owner jobs/earnings split |
| s4-now-direct | Now job (local, 30-min expiry, 50 km radius), far job hidden, local quote, accept, customer cancel, edit/remove open job, direct booking (no Now, tomorrow+), offline operator blocks booking |
| s5-cab | Add cab, 2nd operator invite, Free-plan limits (operators 2, cab 1, trucks 2: 2nd truck allowed, 3rd locked + API PLAN_LIMIT), ride request + fare estimate, cab-only visibility, quote, accept, ride PIN (wrong then right), complete without OTP, drop-off geofence report + "No issue" |
| s6-owner-safety | Emergency contacts, customer SOS hold 3 s + mark safe (operator on the job not told), operator SOS → owner banner + SOS page (customer on the job not told), paid plans off → no price/limits in the API, one blurred "Coming soon" card, no Upgrade, banner "Paid plans coming soon", activation still refused, usage rows open the active-units picker (trucks over the limit → pick + Save; equipment fits → read-only + Close; Operators → seat list + Manage operators; Enter key), operator Using now shows the plan-disabled truck greyed in "Disabled by your owner — not selectable" and preselects the usable truck, feature pin locked, add plant equipment (no default machine: e.g. hint placeholders, save refused without Equipment / Sub type, Sub type first opens the Equipment picker), expired unit document hides/blocks truck |
| s11-skeletons | Every logistics route × role (desktop + 390px) with /api/logistics slowed: shimmer skeleton shown, no bare "Loading…" text, skeleton clears, no OTP/password fields in any API response (incl. Notificationlist_user, getProfile) |
| s12-admin | v2.7.49 approval gate: Pending approval tab + Docs to check, Verify ZINARA / Reject insurance (reason required), reject company (email) then approve (email, units unhidden). Admin panel (sibmba-tasker-admin on :3012 → :4099 API, JWT seeded in sessionStorage): v2.7.36 Simba Tasker | Logistics switch (menu, dashboard, SOS, Support, Notifications per module; logistics audiences + preview + "Simba Logistics:" send) + SOS Management (SOS Alerts: list, View, Acknowledge, Resolve; Helpline Numbers: add / remove, no alert copies) + Equipment Owners (search, badge, profile tabs, unit modal, earnings) + Logistics Jobs (10/page, search by customer/operator, filters, detail) + dashboard tiles + no separate ban (v2.7.44: owners list has a read-only Active / Suspended status, no Ban Owner button, old ban endpoint gone — suspend is tested in s13); operator SOS / owner support ticket / customer job report reach admin; 11 admin pages render; admin logistics-reports + logistics-sos list/resolve; SOS mirror row flips to RESOLVED; probes that admin deactivate is not enforced for role 4; no otp/password in admin responses; cleans up its rows |
| s13-accounts | Admin account actions (v2.7.36), throwaway @e2e users only: User Accounts search in both modules (admins refused), account page (equipment, operators, documents), Suspend 24h owner → operator follows (browse yes; quote no; running job continues; units hidden; web banner), suspended customer / provider blocked from new work, timed suspension auto-lifts, Delete + Undo, Permanent delete with an active job → pending → anonymized when the job ends (email @deleted.invalid, phone 000…, social/device cleared, original email free, "User no longer active" on the job), immediate delete cancels open jobs |
| s14-mobile-operator | Operator pages on phones: every operator route (dashboard, Opportunities, My Jobs, Quotes, Earnings, Analytics, Emergency contacts, Support, job detail) + owner Opportunities / Quotes / Jobs at 320 / 360 / 390 / 402 / 768px — no sideways scroll (names the element that runs off-screen), dashboard cards fit, job tables become stacked cards ≤640px (header hidden, "LABEL  value" lines not glued, cards + Quote now / View / Open buttons on-screen), filter buttons stay inside the card, two-row phone header (≤560px: full-width Tasker|Logistics switch on top, logo · bell · profile · menu below, menu last), dashboard location map stays inside its card and the GPS badge doesn't cover the zoom buttons; desktop 1440 keeps the normal table |
| s7-smoke | Every logistics route for customer/provider/corporate/owner/operator on desktop + 390px mobile (renders, no console errors, no 5xx, no horizontal overflow) + route guards |
| s9-messaging | Email OTP sign-up (code from captured email), WhatsApp OTP sign-up (code from captured template message), WhatsApp failure message, operator invite with the owner's channel pick — default Email + WhatsApp (no SMS), WhatsApp without phone refused (UI + API INVITE_CHANNEL), WhatsApp-only to a non-WhatsApp number → SMS fallback (mock `MOCK_FAIL_WA_TO`), email-only resend (link from email activates), resend invite (old link dead), all channels failing, SOS to emergency contact by email + SMS + WhatsApp + admin email, document-expiry WhatsApp to owner + operator |
| s10-operator-onboard | Fresh owner (email-OTP sign-up) adds a truck (hidden from search without an operator); invite form checks (email required, licence expiry required); full invite with licence no/class, fixed pay, licence + medical docs, truck; invite email/SMS/WhatsApp name the company and share one link; Invited → Opened states; login hint before accepting; password checks; activation; first login (name, truck, licence-expiring warning, emergency-contacts prompt, owner pages blocked, reopened link says “Already accepted — log in” (also after its expiry date; Log in pre-fills the email), cancelled link “no longer valid”); owner sees operator + pay in Edit; operator goes live → truck in search; duplicate email refused; plan seat lock; expired invite (state, dead link, login hint, seat freed); cancel invite; logout/login; mobile layout |
| s15-whatsapp-prefs | v2.7.50 WhatsApp notifications: Free plan card "WhatsApp notifications ✗", profile switch locked for a Free owner + operator ("paid fleet plans" / "Ask your fleet owner"), invite form WhatsApp disabled ("Paid plans only") + API `WHATSAPP_PAID_ONLY`, no WhatsApp to a Free owner / operator; Paid (`L.setPlan`) → switch on by default, plan card ✓, WhatsApp delivered; owner switches OFF in the browser → skipped (opted_out), operator unaffected, stays off after reload, back ON → delivered; customer switch on → off → on; non-boolean refused. Sends go through the real `jobWhatsapp.sendJobWhatsapp` with mocked Twilio. Resets the fleet to Free at the end. |
| s16-forgot-password | v2.7.51 Tasker forgot password (own throwaway corporate + customer): channel picker shows the phone masked ("••• ••• 123") — full number not in the page or the API response, lookup step sends nothing; email path: one email captured, code read from it, resetPass before verify refused (RESET_NOT_VERIFIED), wrong code "Invalid OTP", right code → new password works / old fails, window + codes cleared, second reset refused; WhatsApp path: OTP template to the stored number, reset, login with the new password; a request naming another number still goes to the stored one; object email refused; verify >30 min after request / reset after 10 min refused; codes live on `users` (email_otp / phone_otp / whatsapp_otp / password_reset). Deletes its users. |
| s17-uploads | Upload rules (19 Oct): Fleet add form, unit edit, Post job (+ edit), operator invite — every picker refuses >10 MB and other types (toast), photo pickers refuse PDF / Word; iPhone HEIC (`fixtures/iphone-photo.heic`) stored as a real JPEG ≤1920px + `thumb_`, 2400px JPG resized, PDF stored byte-for-byte, photos render on the unit + job pages; API without the web checks: 10 MB + 1 → `FILE_TOO_LARGE`, exactly 10 MB accepted, `.exe` / PDF-as-photo / Word-as-photo → `FILE_TYPE_NOT_ALLOWED`, corrupt JPG / fake `.heic` → `IMAGE_UNREADABLE` (no 500), extension-less HEIC detected by its bytes, DOCX paper kept |
| s18-uploads-more | Upload cases s17 doesn't cover (fresh Paid owner): corrupt photo on Add truck + Post job → server `IMAGE_UNREADABLE`, "can't be read" toast, form kept, nothing saved; exactly-10 MB photo (stored resized < 1 MB) + 10 MB PDF (byte-for-byte); DOCX paper; JPEG named `.heic`; unit page Edit replaces papers (.heif insurance → JPEG, oversized / .zip refused, untouched paper kept); cab (.heif photo, "mif1" HEIF permit); equipment (HEIC without extension, HEIC named `.jpg` → no `.jpg.jpg`); operator invite → activation → own photo shown; owner edits the operator (new .heif photo, HEIC medical, oversized refused) → operator sees the new photo; operator live → Search card + customer unit page show the converted photos; round-trip return photos (>10 MB / .docx refused, HEIC + HEIF stored as JPEG, shown on the job page); equipment hire site photos; Post job on a 390px phone (toast fits, previews, no sideways scroll, job page photos) |
| s8-ops | Owner reassign (and back), owner reject, multi-transit run, expired operator licence blocks going live, operator login via /login |
| s20-owner-operator | v2.7.61 owner runs his own unit: owner who doesn't self-operate gets no quoting / go-live; Add unit "I operate it myself" + licence + face; blocked until licence, face, owner ID all Verified; Use this unit myself; operator blocked while the owner is on (and back); Unassign frees the unit; go-live race (exactly one wins); job end to end; mid-job unassign / delete refused; reassign to owner; removed operator's quote; multi-transit; alerts; equipment |
| s21-doc-review | v2.7.61 client demo A (registers, one document rejected, replaced, approved); admin reason picker, History popup, zoom + pan, per-photo verify / reject, face row, stricter badge; doc-audit API; owner one-tap replace, deep link highlight; date-only change stays Rejected; optional documents warn, compulsory ones hide; truck without roadworthy saves, is hidden, owner told why |
| s22-whatsapp-trial | v2.7.61 day 59 vs 61, essentials vs extras, customer follows the fleet, reminders 14/7/1 once each, booking reminders, weekly summary, document expiry, free test plan (plan + plan_id), `_testingaccount` grant (temporary yopmail rows, removed at the end), register body stripped, sign-up can't overwrite, resend paths (failed send keeps the first code), phone_verified login, Chat on WhatsApp + admin log, SOS to owner + admin phones. Schedulers run scoped through `backend()` in fleet-helpers.js |
| s23-guest-home | v2.7.61 original guest home (two-card home stays removed), desktop Corporates link, phone bottom nav, lastSection in new tabs, corporate pages without login, EmptyResults fallback, Post a request |
| s24-guest-post-job | v2.7.62 guest fills the job form, draft saved, signs in to post; owners and operators blocked |
| s25-app-gap-checks | v2.7.63 keep-alive, licence label, unread after leaving a thread, `mine=1` |
| s26-one-free-plan | v2.7.64 one Free plan: 60 days of Paid benefits from approval, still Free, limits and locks when over, never restarts |
| s27-owner-ids | v2.7.65 one Owner ID per kind, admin checks each, driving licence ID not asked twice, rejections, phone width |

## v2.7.66 stages

| Stage | Covers |
|---|---|
| s29-compulsory-docs | ZINARA + face compulsory; licence and roadworthy optional |
| s30-one-verification | One-form onboarding, Approve all, later units |
| s31-job-visibility | Operating area, return loads, can't-carry, env default |
| s32-job-email | New-job emails to fleets and customer |
| s33-market-switch | Services/Logistics choice for logged-in roles |
| s34-client-fixes | "New" ratings, payment text, plus codes, tax expiry |
| s35-face-camera | Live camera, its errors, who can change a face photo |
| s36-client-points-nov12 | Customer privacy, wording, return weight, carriage |
| s37-login-landing | Owners and operators land on their dashboard after signing in from a Logistics page |
| s38-profile-phone | /edit-profile shows the stored phone; Change sends a code to the new number (WhatsApp / SMS) and saves it only after the code; taken / same number and wrong code refused (owner + customer) |
| s39-client-test-nov16 | Client field test 14–15 Nov fixes: leading 0 refused / dropped, PATCH /me phone rule, Available lapses after the check-in period (not bookable, admin Offline + last seen, one-tap Go online, "Still online here?"), all open checks listed, edit + resubmit after rejection, "Sent only to you" chip, Simba Tasker wording |
| s40-client-points-nov17 | Client points 17 Nov: a 15 t truck shows "15 tons" (no "20 ton" band), can't see/quote an 18 t job; direct booking saves "Vehicle: 15 ton" and refuses 18 t, edit keeps it; owner unit page shows one status (Listed / Hidden — documents expired / Disabled / Plan limit) and no bare "regular"; document-expiry in-app + WhatsApp messages captured to docs/logistics/client-nov17/expiry-messages; sign-in / sign-up / home numbers 3,800+ · 650+ · 4.1★ |
| s42-signup-taken | Sign-up "already registered" on step 1 (27 Nov): `/user/check-available` (owner: verified email/phone, any case, trunk 0; customer: email only; no holder details); register refuses the email in capitals; owner form shows the email + phone lines with a Sign in link (role + email), Next stays on step 1, a free email/number clears them and reaches step 2; customer form shows the same email line; Sign in opens login with the email filled; Provider/Corporate Sign Up (email in capitals) → no code window; owner email taken after step 1 → Skip returns to step 1 with the error; undeliverable email at Skip → step 1 with the message (was hidden); unfinished owner sign-up not counted (customer counts it); register refuses a taken phone and unfinished-email + verified-phone |
| s43-client-nov27 | Client field test 27 Nov: unit waiting for ZINARA check → UNIT_NOT_READY + strip; admin verify / Approve all → LOGISTICS_UNIT_READY to operator + owner, operator home clears on the event (no reload) and on the 30-s re-check, owner "Use this unit myself" unlocks; licence Ordinary / Commercial on /me/documents, sub-user create/edit (document_licence_categories, document_expiry_updates), owner-operator enable, driving-licence owner ID (business-docs + register), old clients without a category, admin + /me payloads, ordinary not "no expiry set"; operator setup page (Ordinary default, no date; Commercial shows Retest / expiry date) and verification page |
| s44-auto-verified-badge | Automatic Verified badge (27 Nov): pending → off; approval with verified documents → on + "added" notice; POST /owners/badge can't force it; new owner ID copy pending → off + notice naming what's missing; rejected → off (company back to approval), new copy verified + re-approved → on; expired passport → hourly pass turns it off (notice), renewed → on silently; search row carries it on a live unit; admin profile shows "Verified badge: on / not yet + missing", no Set/Remove buttons on profile or owners list |
| s45-owner-screens-nov24 | Owner screens 24 Nov (B36): owner using a unit hides Manage operators / invites / Add operator, Stop using brings them back; data.occupancy on GET /asset/:id; on a job the chip pulses (log-chip--live), "View job" button on unit page, fleet list and Availability, no Stop using; phone (390 px): My Vehicles, Operators, Availability, Equipment rows are cards, no sideways scroll, unit Details label-left/value-right; Add form: carriage on one row, no Needs operator / Operators needed / Operating range, "I operate it myself" default + link to the other choices, truck asks only for ZINARA, phone hides the fleet list |
| s46-unit-papers-gate | Unit papers gate 24 Nov (B37): GET /logistics/operator-dashboard unit_block (null / DOC_PENDING_CHECK), operator picker chip "Awaiting document check", owner Availability Offline only + hint, expired ZINARA → DOCS_EXPIRED, rejected → DOC_REJECTED wording, live operator taken offline by the 5-min sweep + "You went offline", offline always allowed, ZINARA upload without a date refused |
| s47-add-unit-checks | Add-unit checks 27 Nov (B42): truck Capacity * (form + API `CAPACITY_REQUIRED`, PATCH can't clear it); invite email checked before the unit is saved — `eqop2711`, operator / owner email (`EMAIL_IN_USE`), pending invite (`INVITE_PENDING`) shown under the field and nothing saved; `POST /logistics/sub-user/check-email` cases; good email saves truck + invite |
| s48-operator-face-profile | Operator photo 27 Nov (B43): verified face card gone from /logistics/driver; Edit profile shows the face photo (Verified chip, "Update with a selfie", no #upload-profile); selfie → Pending + profile_image = face; createProfile ignores an operator's profile_image; owner keeps the picker |

The page's camera is mocked in `lib.js` (`mockCameraScript`): `L.addFacePhoto` feeds it a test face, `window.__e2eCameraError` makes it fail, and `window.__e2eRealCamera` uses Chrome's fake device.
