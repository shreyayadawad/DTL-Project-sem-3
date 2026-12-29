# Product Requirements Document: Pass It On

**Project:** Pass It On, an RVCE hostel exchange website
**Version:** 2.0 | **Status:** Implemented and tested (frontend + backend)

**Contents:** 1 Overview · 2 Goals · 3 Users · 4 Methodology · 5 Architecture · 6 Tech Stack · 7 Environment Definition · 8 Frontend Plan · 9 Backend Plan · 10 Authentication · 11 Authorization · 12 Database · 13 Functional Requirements · 14 Non-Functional Requirements · 15 Testing · 16 End-to-End Scenarios · 17 Agent Instructions · 18 Risks · 19 Metrics · 20 Roadmap

---

## 1. Overview
Pass It On lets RVCE hostellites **sell, buy, give away and borrow** everyday campus items such as lab coats, calculators, mattresses, components and books. Signed-in students browse all students' active listings and budget-match against other students' active listings; their own listings are excluded from matching. Students can **borrow items for a time slot** (for example, a lab coat from 11:30 to 13:30), and can **save a list** to be alerted when a matching item is listed.

**Problem:** seniors leave with usable items; juniors pay retail for things they need briefly. Existing campus marketplaces are listing-based and do not cover borrowing, budget matching or free giveaways.

## 2. Goals and Non-Goals
**Goals**
1. Create an account and sign in within a minute; only signed-in users can see anything else.
2. List an item with a photo and price in under a minute (price 0 = free).
3. Browse all students' active listings and budget-match against other students' active listings.
4. Request or offer a borrow slot and get matched.
5. Save a list and get an alert when a match appears.
6. Protect user data: hashed passwords, signed sessions, owner-only changes, RVCE-domain accounts, and phone numbers shared only after consent.

**Non-Goals (this version):** online payments, delivery, in-site chat, native apps, and admin dashboard.

## 3. Users and Stakeholders
| Stakeholder | Role | Needs |
|---|---|---|
| Sellers (mostly seniors) | List or give away items | Fast listing, find buyers, remove listings |
| Buyers (mostly juniors) | Find items within budget | Budget matching, starter list, alerts |
| Borrowers | Need an item for a few hours | Time-slot matching |
| Lenders | Lend spare items | Control over time and whether to share a phone number |
| Project team | Build and maintain | Clear scope, simple stack, tests |
| Faculty guide / evaluators | Assess the project | Documentation, working demo, tests |
| Hostel wardens / admin (indirect) | Student conduct | RVCE-only users (future), reporting (future) |

**Personas:** Ananya (4th year ECE, clearing her room), Rohan (1st year CSE, building a starter kit on a budget), Vikram (2nd year ME, needs a lab coat for two hours today).

## 4. Methodology
**Agile (Scrum-lite) with user-centred design**, suited to a small student team.
- **Sprints:** 1 week each, ending with a demo and short retrospective.
- **Board:** Kanban (To Do, In Progress, Review, Done) on GitHub Projects or Trello.
- **Prioritisation:** MoSCoW. **Version control:** Git, feature branches, pull requests with one reviewer.
- **Design process:** wireframe → build → test with 5 to 8 hostellites → refine.
- **Test-first for rules:** every rule in sections 10, 11 and 13 has a test in `tests/` before the feature is called done.
- **Definition of Done:** acceptance criteria met, `npm test` passes, works on a phone and desktop, no console errors, reviewed and merged, docs updated.

## 5. Architecture
```mermaid
flowchart LR
  B[Browser: HTML + CSS + JS] -- "HTTPS, JSON, Bearer token" --> S[Node.js server]
  S --> A[Auth: scrypt + signed tokens]
  S --> Z[Authorization checks per route]
  S --> V[Validation]
  S --> D[(SQLite database)]
  S -- serves --> P[public/ static files]
```
- **Style:** one server process that serves both the static frontend and a JSON API under `/api`. Same origin, so no CORS setup is needed.
- **Layers:** `public/` (presentation) → `server/app.js` (routes: authenticate → authorize → validate → act) → `server/db.js` (data).
- **Trust boundary:** the browser is untrusted. Every rule that matters (who can delete, who sees phone numbers, what is valid) is enforced on the server; the frontend only displays results.
- **Request lifecycle:** security headers → route lookup → token check → body size limit and JSON parse → validation → handler → JSON response.

**Project structure**
```
pass-it-on/
├── public/        index.html, style.css, script.js      (frontend)
├── server/        config.js, auth.js, db.js, app.js, seed.js, index.js
├── tests/         api.test.js                           (API + end-to-end)
├── .env.example   environment template
├── AGENTS.md      instructions for AI coding agents
└── package.json
```

## 6. Tech Stack
| Layer | Choice | Why |
|---|---|---|
| Markup / style / logic | HTML5, CSS3, vanilla JavaScript (ES2022) | Course requirement; no build step |
| Server | Node.js 22.13+ using built-in `http` | Zero dependencies, nothing to install |
| Database | SQLite via built-in `node:sqlite` | One file, real SQL, constraints, easy backup |
| Password hashing | `crypto.scrypt` with a random salt per user | Slow, memory-hard hashing |
| Sessions | HMAC-SHA256 signed token (JWT format), expiry in the token | Stateless, simple |
| Testing | `node:test` and `assert`, built-in `fetch` | No test framework to install |
| Tools | VS Code, Chrome DevTools, Git/GitHub, curl or Postman | Standard |
| Hosting | Render free web service for demos; persistent-disk host for durable use | SQLite needs writable storage; Render free storage is ephemeral |

*Note:* `node:sqlite` is marked experimental in Node 22 and prints a warning on start. It works well for this project. If your hosting provider offers an older Node, port `server/db.js` to `better-sqlite3`; the rest of the code does not change.

## 7. Environment Definition
Three environments, all configured by environment variables read in `server/config.js`.

| | development | test | production |
|---|---|---|---|
| Purpose | Daily work | Automated tests | Real users |
| `NODE_ENV` | `development` | `test` | `production` |
| Database | `data/passiton.db` | `:memory:` (wiped every run) | SQLite file at `DB_PATH`; free Render storage is ephemeral |
| `JWT_SECRET` | optional (random per start) | optional | **required, 32+ random chars** |
| Demo data | `SEED_DEMO=true` allowed | created by tests | never seeded; known legacy demo accounts and the complete five-listing fixture set are removed at startup |
| HTTPS | no | no | required (provided by the host) |

**Variables** (copy `.env.example` to `.env`; `.env` is git-ignored)
| Variable | Default | Meaning |
|---|---|---|
| `NODE_ENV` | development | Environment name; anything else is rejected |
| `PORT` | 3000 | Port to listen on |
| `DB_PATH` | `./data/passiton.db` | Database file, or `:memory:` |
| `JWT_SECRET` | random in dev | Secret that signs tokens; the server refuses to start in production without a strong one |
| `TOKEN_TTL_HOURS` | 72 | How long a sign-in lasts |
| `MAX_BODY_KB` | 1024 | Largest request body |
| `LOGIN_MAX_FAILURES` / `LOGIN_WINDOW_MIN` | 5 / 10 | Failed-login limit per phone and IP |
| `SEED_DEMO` | false | Adds demo users and listings to an empty development database; production removes known demo accounts and the complete legacy fixture set |
**Setup**
```
node --version        # must be 22.13 or newer
cp .env.example .env  # then edit
npm start             # http://localhost:3000
npm test              # runs all tests
SEED_DEMO=true npm start   # with demo data (login rohan.k@rvce.edu.in / demo1234)
```
**Production checklist:** set `NODE_ENV=production` and a long random `JWT_SECRET`; serve over HTTPS. On Render free, `DB_PATH=/tmp/passiton.db` is demo-only because the filesystem may reset. For durable user data, deploy on a host with a persistent disk and point `DB_PATH` to that disk; back up the database file regularly.

## 8. Frontend Plan
**Pages (views in one HTML file):** Auth (sign up / sign in), Home (browse), Sell, Buy, Borrow/Lend, Alerts.

| Area | Plan |
|---|---|
| Routing | `show(id)` toggles the `active` view; if no user is signed in it always shows Auth |
| State | `token` (saved in `localStorage`) and `me` (loaded from `GET /api/me` on start) |
| Data | One `api()` helper adds the Bearer token, parses JSON and turns errors into messages; a 401 signs the user out |
| Rendering | DOM built with `textContent` only, so user text can never run as code |
| Photos | Resized to 500 px JPEG in the browser before upload |
| Filters | Category chips and a Free-only chip on Home; optional category on Buy |
| Feedback | Toast messages for success and errors; badge on Alerts |
| Accessibility | Labels on every input, visible focus, reduced-motion support, keyboard-usable chips |
| Responsive | CSS Grid with `auto-fill`, stacked fields under 520 px |

**Frontend sprints:** (1) wireframes and design tokens, (2) auth pages and guard, (3) sell + browse, (4) buy + matching, (5) borrow/lend, (6) alerts, (7) polish and phone testing.

## 9. Backend Plan
**Modules**
| File | Responsibility |
|---|---|
| `config.js` | Reads and validates environment variables |
| `auth.js` | Password hashing, token signing/verifying, login rate limiter |
| `db.js` | Opens SQLite and creates tables |
| `app.js` | Routes, validation, authorization, security headers, static files |
| `seed.js` | Optional demo data |
| `index.js` | Starts the server |

**API** (`✓` = sign-in required)
| Method and path | Auth | Purpose |
|---|---|---|
| `GET /api/health` | no | Liveness check |
| `POST /api/signup` | no | Create an `@rvce.edu.in` account; returns token and user |
| `POST /api/signin` | no | Sign in with RVCE email and password |
| `GET /api/me` | ✓ | Current user |
| `GET /api/listings?category=&free=1` | ✓ | Browse all students' active listings; identifies the current user's own items, **no phone numbers** |
| `GET /api/listings/mine` | ✓ | Your own listings |
| `POST /api/listings` | ✓ | Create; also creates alerts for matching saved lists |
| `DELETE /api/listings/:id` | ✓ owner | Permanently remove your listing and its notifications |
| `POST /api/listings/:id/sold` | ✓ owner | Record a selected pending/accepted buyer, remove the listing and related notifications, and notify the buyer |
| `POST /api/listings/:id/buy` | ✓ | Send a known listing owner an in-site purchase and phone-exchange request |
| `POST /api/match` | ✓ | Items + budget (+ category) → matches other students' active listings, excluding the current user's items; seller identity but no phone |
| `POST /api/borrow` | ✓ | Post need/offer for a slot; matching students receive in-site notifications |
| `POST/GET /api/wishlists`, `DELETE /api/wishlists/:id` | ✓ owner | Saved lists |
| `GET /api/notifications`, `POST /api/notifications/read` | ✓ owner | Alerts |
| `POST /api/notifications/:id/contact-request` | ✓ owner | Request a phone exchange from a matching lend offer |
| `POST /api/contact-requests/:id/respond` | ✓ recipient | Approve or decline; only approval shares both phone numbers |

**Matching rules**
- *Items:* a listing matches a wanted item if either name contains the other (case-insensitive), or an item inside its bundle does.
- *Total:* sum of the cheapest match for each item; `fits` is true if the total is within budget.
- *Listing visibility:* browse and budget-match results are limited server-side to the signed-in user's active listings; listings from other users are not included.
- *Borrow:* opposite type, different person, same date, similar item, and the lender's window must **cover** the borrower's slot.
- *Alerts:* when a listing is created, every other user's saved list is checked (price within budget, category fits, an item matches) and a notification is stored.
- *Requests:* clicking Buy creates an in-site phone-exchange request for the listing owner. A matching urgent borrow request (🚨) creates the same request for the lender; when a lend offer matches a borrower, the borrower gets an alert and can request the exchange. The recipient may approve or decline. Both phone numbers remain private unless approved, then both people see the approved number in their in-site notifications.
- *Sales:* a seller may mark a listing sold if there is at least one pending or accepted purchase request, choose which requester bought it, and confirm. The server stores sale details without the photo, permanently deletes the listing and its linked notifications, and notifies the selected buyer.
- *Live alerts:* the unread badge checks for updates periodically while the site is open.

**Error format:** `{ "error": "message" }` with 400 (invalid input), 401 (not signed in), 403 (not allowed), 404, 405, 409 (duplicate), 413 (too large), 429 (too many attempts), 500.

## 10. Authentication (who are you?)
- **Sign up:** name, RVCE email ending in `@rvce.edu.in`, 10-digit phone, year, branch, optional hostel, password (6+ characters). Email and phone are unique.
- **Sign in:** RVCE email + password. The API rejects addresses outside the RVCE domain; it does not yet verify mailbox ownership by email link or OTP.
- **Existing accounts:** startup migrates the existing SQLite schema without dropping user data. An old phone-based account can link its RVCE email from sign-up by entering its existing phone and password once; subsequent sign-ins use email.
- **Password storage:** `scrypt` with a unique 16-byte salt; only `salt:hash` is stored. The password is never returned or logged.
- **Password comparison:** constant-time. Wrong email and wrong password give the same message, so attackers cannot learn which emails exist.
- **Brute-force protection:** after `LOGIN_MAX_FAILURES` failures within `LOGIN_WINDOW_MIN`, that email + IP gets 429.
- **Session:** a signed token containing the user id and an expiry (`TOKEN_TTL_HOURS`). The server checks the signature, expiry and that the user still exists on every request.
- **Frontend guard:** signed-out visitors can only reach the Auth view; the server independently refuses every protected API call without a valid token.
- **Known limitation:** the token is kept in `localStorage`, so it is exposed if the site has a script-injection bug. Mitigations in place: no `innerHTML` with user data, and a Content-Security-Policy that blocks inline and third-party scripts.
- **Planned:** RVCE email verification, password reset, sign out on all devices.

## 11. Authorization (what may you do?)
| Resource | Read | Create | Change / delete |
|---|---|---|---|
| Public pages and `/api/health`, signup, signin | anyone | anyone | n/a |
| Listings (browse/match) | signed-in users, all active listings without phone; matching excludes the current user's own listings | signed-in | **owner only** (403 otherwise) |
| Other-student contact details | name/year/branch may be shown for a match or request; phone is returned and displayed only in an alert for an approved contact exchange | n/a | n/a |
| Borrow posts | not listed; matches for your own post show identity only, with phone exchange controlled by recipient approval | signed-in | n/a |
| Saved lists (wishlists) | **owner only** | signed-in | **owner only** (404 for others) |
| Notifications | **owner only** | created by the server | owner marks read |
| Other users' password hashes | **nobody** | n/a | n/a |

**Database authorization:** the browser never touches the database. Only the server does, using prepared statements with `?` placeholders (no SQL built from user text), foreign keys with `ON DELETE CASCADE`, and `CHECK` constraints (price ≥ 0, borrow type). Ownership is checked in the handler *and* in the query where possible (for example `DELETE ... WHERE id = ? AND user_id = ?`). The database file must have file permissions limited to the app's user and must never be inside `public/`.

## 12. Database Design (SQLite)
| Table | Columns |
|---|---|
| `users` | id, name, email (unique, RVCE domain), phone (unique), year, branch, hostel, password_hash, created_at |
| `listings` | id, seller_id → users, item, category, price, condition, photo, bundle (JSON list), status, created_at |
| `borrow_posts` | id, user_id → users, type (need/offer), item, date, from_time, to_time, created_at |
| `wishlists` | id, user_id → users, items (JSON list), budget, category, created_at |
| `contact_requests` | id, requester_id → users, recipient_id → users, context_type, item, context_details, listing_id, status, created_at, updated_at |
| `buy_requests` | id, listing_id → listings, buyer_id → users, seller_id → users, status (pending/accepted/rejected), created_at, updated_at |
| `notifications` | id, to_user_id → users, seller_id → users (notification actor), text, is_read, contact_request_id, listing_id, action, related item/details, created_at |
| `sales` | id, listing_id (retained after listing removal), item, category, price, seller and buyer identity snapshots, sold_at; no photo |

The SQLite database at `data/passiton.db` is the local dataset. Startup applies additive schema migrations so existing user/listing data is retained. Listing removal uses SQL `DELETE` (not a soft-delete), and SQLite secure deletion is enabled. Photos are stored as small data URLs (about 40 KB after resizing) to keep the project simple. For scale, move them to file or object storage and keep only the URL in the table. Render's free service has no persistent disk, so its SQLite file can be lost on restart or redeploy; use a persistent-disk host for real user data.

## 13. Functional Requirements
Priority: **M** Must, **S** Should, **C** Could. Status: all M and S are implemented and tested.

| ID | Requirement | P |
|---|---|---|
| FR-A1 | Signed-out visitors see only sign up / sign in | M |
| FR-A2 | Sign up with an `@rvce.edu.in` email, name, phone, year, branch, hostel (optional), password | M |
| FR-A3 | Sign in with RVCE email and password; existing email on sign up redirects to sign in | M |
| FR-A4 | After sign-in the home page opens with Sell, Buy and Borrow/Lend | M |
| FR-A5 | Sign out; session survives a page refresh until it expires | M |
| FR-S1 | Create a listing (photo, name, category, price 0+, condition) | M |
| FR-S2 | Starter-kit listings with included items | S |
| FR-S3 | Browse with category chips and Free-only filter | M |
| FR-S4 | View and remove your own listings | M |
| FR-S5 | Select an eligible buyer, record a photo-free sale, permanently remove the listing, and notify the buyer | M |
| FR-B1 | Item list + budget → matches only the user's own listings, cheapest first, total and fit-to-budget message | M |
| FR-B2 | Matches include starter kits that contain the item; optional category filter | S |
| FR-B3 | One-tap 1st-year starter list | S |
| FR-B4 | A purchase request sends an in-site phone-exchange request to the listing owner when the listing is otherwise known | M |
| FR-L1 | Borrow/lend a time slot with matching on coverage | M |
| FR-L2 | Matching borrow/lend posts notify the other student in-site; borrow requests are marked urgent | M |
| FR-P1 | Exchange phone numbers only after the recipient approves; approval notifies both students | M |
| FR-N1 | Save a list as an alert; alert created when a match is listed; unread badge | S |
| FR-N2 | View and delete saved lists | S |
| FR-N3 | Request alerts display promptly while the recipient keeps the site open | S |
| FR-X1 | RVCE email verification | C |
| FR-X2 | Ratings, return reminders, hostel-block filter | C |

## 14. Non-Functional Requirements
- **Security:** hashed passwords, signed tokens, rate-limited login, input validation on every field, parameterised SQL, request size cap, path-traversal protection, headers (`nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, Content-Security-Policy).
- **Privacy:** phone numbers are never shown in browse results or before approval. Neither party receives the other's number until the recipient approves a contact-exchange request; after approval, each student's Alerts displays the other person's phone number.
- **Performance:** home page loads in under 3 seconds on hostel Wi-Fi; photo resize keeps requests small.
- **Reliability:** database constraints prevent bad data even if a bug slips into the code; free Render storage is not durable.
- **Accessibility and responsiveness:** keyboard usable, visible focus, works from 360 px width.
- **Browser support:** current Chrome, Edge, Safari, Firefox.
- **Maintainability:** no runtime dependencies; one command to run and one to test.

## 15. Testing
**Layers**
| Layer | What | How |
|---|---|---|
| Unit-style | Configuration rules | `loadConfig` called with fake environments |
| API | Every route's success and failure cases | Real server on a random port, in-memory database, `fetch` |
| Security | Auth, authorization, privacy, injection, oversized and malformed input | Same suite |
| End to end | Full user journeys through the API | Same suite (see section 16) |
| Manual (browser) | UI, layout, camera upload, phone | Checklist below |

Run with `npm test`. The current suite has **25 tests, all passing**.

**Automated test cases**
| # | Test | Expected |
|---|---|---|
| 1–2 | Config: production without a strong `JWT_SECRET`; bad `NODE_ENV` / `PORT` | Refuses to start |
| 3 | Demo seed and production cleanup | Development creates five demo users; production removes the known demo accounts or the complete five-listing fixture set, preserving individual similar listings |
| 4 | Signup with bad phone/email, short name, bad year, short password | 400 |
| 5 | Valid RVCE signup, then duplicate phone/email | 201 with token and no password; then 409 |
| 6 | Existing phone account links RVCE email without losing saved data | Old token blocked until linked; email sign-in works after |
| 7 | Stored password | Is `salt:hash`, not the plain text |
| 8 | Sign in by RVCE email: right / wrong / repeated wrong | 200 / 401 / 429 |
| 9 | No token, garbage token, tampered token, valid token | 401, 401, 401, 200 |
| 10 | Delete a listing as non-owner, owner, owner again | 403, 200, 404; row is absent from SQLite |
| 11 | Seller sale: multiple eligible buyers, wrong owner, invalid buyer and repeat sale | Correct sale saved without photo; listing and linked notifications removed; selected buyer notified; 403/400/404 failures |
| 12 | Cross-account browse and match | Another signed-in user sees the seller's active listing and can match it; the seller's phone is not returned |
| 13 | Purchase request and approval | Owner can approve; both phones appear only after approval |
| 14 | Older purchase notifications | Existing alerts become actionable without duplicate notifications |
| 15 | Declined contact request | Requester gets no phone number |
| 16 | Another user's saved list | Not visible, cannot delete (404) |
| 17 | Negative price, unknown category, `javascript:` photo, 2 MB body, broken JSON | 400, 400, 400, 413, 400 |
| 18 | SQL text in an item name | Stored as plain text; database intact |
| 19 | Static files, headers, `..%2F` path trick | 200 with headers; 403/404 |
| 20 | Matching: order, bundles, missing items, total, category, free filter | As specified |
| 21 | Borrow coverage, invalid slot, repeat submission | Only covering lender matches; 400; no duplicate row |
| 22 | Borrow/lend phone exchange | Both directions require approval; no numbers before approval |
| 23 | End to end alert journey | See section 16 |

**Manual checklist (browser)**
1. Fresh browser opens on sign up only; no menu visible.
2. Sign up → home opens; refresh → still signed in; sign out → back to sign up.
3. Non-RVCE email is rejected; wrong password shows an error; existing RVCE account switches to sign in.
4. List an item with a camera photo on a phone; it appears on Home and under "Your listings".
5. Browse on another signed-in account and confirm it shows the seller's active listing; budget matching finds another student's listing but never the current user's own item.
6. Category chips and Free-only filter change the Home list.
7. Buy matching offers other students' listings; seller identity is visible, but phone numbers stay hidden until contact exchange approval.
8. Buy an item: seller receives a phone-exchange request; decline keeps numbers private; approval displays both students' phone numbers in their Alerts.
9. Borrow/lend: matching urgent request or lend offer appears in Alerts; phone exchange requires recipient approval.
10. Try `<b>test</b>` as an item name: it must show as plain text.
11. Test at 360 px width and with the keyboard only (Tab through forms).
12. As a seller with buyer requests, mark the item sold, select the buyer if there are several, and confirm the listing disappears.

## 16. End-to-End Scenarios
**E2E-1: shared marketplace.** Seller lists an active item → another signed-in student sees it in Browse and can find it through budget matching → the seller receives the purchase and phone-exchange request → phone numbers remain private until approval.
**E2E-2: alert journey (automated, test 21).**
1. Junior and senior sign up.
2. Junior searches "arduino uno", finds nothing, saves an alert (budget ₹500, Project components).
3. Senior lists an Arduino at ₹900 → no alert (over budget).
4. Senior lists an Arduino at ₹450 → junior gets an unread alert with the senior's identity, but no phone number.
5. Senior has no alert; junior marks alerts read; browse and matching remain limited to the junior's own listings.

**E2E-3: borrow.** Lender offers a lab coat 10:00–14:00; borrower asks for 11:30–13:30 on the same date → matched and sends a phone-exchange request; numbers remain private until the lender approves.
**E2E-4: privacy.** User A lists an item → user B's browse/match feeds do not expose it → if B already has a valid listing reference and requests contact, A may decline or approve; only approval displays each student's phone number in their Alerts.

## 17. Agent Instructions
These rules are also in `AGENTS.md` at the project root. They are for AI coding assistants (and new teammates) working on this repository.

**Project facts**
- Zero-dependency Node.js 22.13+ app: `server/` (API) and `public/` (frontend). No frameworks, no build step. Do not add dependencies without asking.
- Commands: `npm start` (run), `npm run dev` (auto-restart), `npm test` (all tests). Run `npm test` before and after every change.

**Rules**
1. **Server decides.** Authentication, authorization and validation live in `server/app.js`. Never move a security rule into the frontend only.
2. **New routes** use the existing `route(method, pattern, auth, handler)` pattern: authenticate (`auth: true` unless truly public), authorize ownership, validate every field with the helpers, then act. Add at least one success test and one failure test in `tests/`.
3. **SQL:** prepared statements with `?` only. Never build SQL from user text.
4. **Privacy:** never return `password_hash`. Never return another user's `phone` until the recipient approves a contact request; then show the number only in approved notifications.
5. **Frontend output:** build DOM with `el()` and `textContent`. Never use `innerHTML`, inline `onclick` attributes, inline styles or inline scripts (the Content-Security-Policy blocks them).
6. **Secrets:** read configuration only through `server/config.js`. Never hard-code secrets; never commit `.env`; keep `.env.example` in sync when adding a variable, and document it in section 7.
7. **Environment:** production must fail fast on weak configuration. Do not weaken checks in `config.js`.
8. **Style:** small functions, clear names, comments that explain *why*. Keep the frontend plain HTML, CSS and vanilla JS.
9. **Docs:** update this PRD (API table, requirements, tests) when behaviour changes.

**Definition of Done for an agent task:** tests added and passing; no new dependencies; security rules above respected; PRD updated; a short summary of what changed and how it was checked.

**Do not:** disable or loosen tests to make them pass, store plain-text passwords, expose other users' data, log passwords or tokens, or edit files outside the project folder.

## 18. Risks and Mitigations
| Risk | Mitigation |
|---|---|
| Strangers join | Enforce the RVCE email domain; add mailbox verification and a report/block option |
| Phone number misuse | Require recipient approval before showing either student's number |
| Brute-force sign-in | Rate limit implemented; consider CAPTCHA if abused |
| Database loss | Render free is ephemeral; use a persistent-disk host and regular backups for durable data |
| `node:sqlite` still experimental | Isolated in `db.js`; swap to `better-sqlite3` if needed |
| Photos make the database large | Resize now; move to file/object storage if it grows |
| Single server process | Fine for one college; add a process manager and monitoring before launch |
| Low adoption | Launch at semester end when seniors clear rooms; share in hostel WhatsApp groups |

## 19. Success Metrics
Registered users and weekly actives · listings created and given away · cross-account listing matches · borrow requests fulfilled · alerts that led to a connection.

## 20. Roadmap
**Next:** RVCE mailbox verification and password reset · cloud or object storage for photos.
**Later:** ratings and trust badges · return reminders · group buying · hostel-block filter · installable app (PWA) · WhatsApp connect button · admin moderation.
