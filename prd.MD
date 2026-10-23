# Product Requirements Document: Pass It On

**Project:** Pass It On, an RVCE hostel exchange website
**Scope of this PRD:** Frontend, plus the authentication and database design the frontend will connect to
**Version:** 1.0 | **Status:** Draft for review

---

## 1. Overview
Pass It On lets RVCE hostellites **sell, buy, give away and borrow** everyday campus items such as lab coats, calculators, mattresses, books and electronics. Unlike a normal listing site, buyers enter a **shopping list and a budget**, and the site matches them with sellers. Students can also **borrow items for a time slot** (for example, a lab coat from 11:30 to 13:30).

## 2. Problem Statement
- Seniors leave the hostel with usable items and have no easy way to pass them on.
- Juniors buy new items at retail price, even for things they need only briefly (lab coat, calculator for one exam).
- Existing campus marketplaces focus on selling at a fixed price and do not support short-term borrowing, budget-based search or free giveaways.

## 3. Goals and Non-Goals
**Goals**
1. A student can create an account and sign in within one minute.
2. A seller can list an item with a photo and price in under one minute.
3. A buyer can enter a list and budget and see matching sellers instantly.
4. A student can request or offer a borrow slot and get matched.
5. Students can save a list and be alerted when a matching item is listed.

**Non-Goals (this version)**
- Online payments (payment happens in person)
- Native mobile apps (the site is a mobile-friendly web app)
- Delivery or shipping
- Chat inside the site (contact is through shared phone number)

## 4. Users and Stakeholders
| Stakeholder | Role | What they need |
|---|---|---|
| **Sellers (mostly seniors)** | List items to sell or give away | Quick listing, find buyers fast, remove listings |
| **Buyers (mostly juniors)** | Find items within a budget | Budget matching, starter kit, alerts |
| **Borrowers** | Need an item for a few hours | Time-slot matching, reliable lenders |
| **Lenders** | Lend spare items | Control over time and who gets their number |
| **Project team (developers)** | Build and maintain the site | Clear scope, simple stack |
| **Faculty guide / evaluators** | Assess the project | Clear documentation, working demo |
| **Hostel wardens / college admin (indirect)** | Oversee student conduct | Verified RVCE-only users, report option |

### Personas
- **Ananya, 4th year ECE:** leaving hostel in May, wants to clear her mattress, bucket and books quickly.
- **Rohan, 1st year CSE:** just arrived, wants a full set of basics on a small budget.
- **Vikram, 2nd year ME:** forgot his lab coat, needs one for two hours today.

## 5. Methodology
**Agile (Scrum-lite) with user-centred design**, suited to a small student team.
- **Sprints:** 1-week sprints, each ending with a demo and a short retrospective.
- **Backlog:** user stories in a Kanban board (GitHub Projects or Trello): To Do, In Progress, Review, Done.
- **Prioritisation:** MoSCoW (Must, Should, Could, Won't).
- **Design process:** sketch wireframes, build a clickable prototype, test with 5 to 8 hostellites, then refine.
- **Version control:** Git with feature branches and pull requests; at least one reviewer per merge.
- **Definition of Done:** works on mobile and desktop, passes the acceptance criteria, no console errors, reviewed and merged.

## 6. Tech Stack
| Layer | Choice | Reason |
|---|---|---|
| Structure | HTML5 | Semantic, accessible pages |
| Styling | CSS3 (Flexbox, Grid, variables) | Responsive layout, no framework needed to start |
| Logic | Vanilla JavaScript (ES6+) | Matches the course requirement; simple to learn |
| Authentication | **Firebase Authentication** (email + password, college email verification) | Hosted, secure, no server needed for the frontend |
| Database | **Cloud Firestore** (NoSQL) | Real-time updates for alerts; free tier is enough |
| Image storage | **Firebase Storage** | Stores item photos, returns a URL |
| Hosting | Firebase Hosting or Vercel | Free, HTTPS, easy deploys |
| Tools | VS Code, Live Server, Chrome DevTools, Git/GitHub, Figma (wireframes) | Standard workflow |
| Testing | Manual test checklist, Lighthouse | Accessibility and performance |

*Prototype note:* the current prototype stores data in the browser's localStorage. Firebase replaces `load()` and `save()` in `script.js`.

## 7. Functional Requirements
Priority: **M** Must, **S** Should, **C** Could.

### 7.1 Authentication
| ID | Requirement | Priority |
|---|---|---|
| FR-A1 | The first page a visitor sees is sign up / sign in; no other page is reachable while signed out | M |
| FR-A2 | Sign up collects name, phone, year, branch, hostel (optional), password | M |
| FR-A3 | Sign in with phone and password; an existing number is redirected to sign in | M |
| FR-A4 | After sign up or sign in, the user lands on the home page with Sell, Buy and Borrow/Lend options | M |
| FR-A5 | Sign out button always visible when signed in | M |
| FR-A6 | Verify RVCE email (OTP or verification link) before first use | S |
| FR-A7 | Password reset by email | C |

### 7.2 Selling and Browsing
| ID | Requirement | Priority |
|---|---|---|
| FR-S1 | Create a listing with photo (camera or gallery), name, category, price (0 means free), condition | M |
| FR-S2 | Photos are resized in the browser before upload | S |
| FR-S3 | Categories: Lab gear, Tech & gadgets, Project components, Hostel & transit, Study & leisure, Other | M |
| FR-S4 | A listing can be a **starter kit** (several items, one price) | S |
| FR-S5 | Home page shows all listings with category chips and a **Free only** filter | M |
| FR-S6 | A seller can view and remove their own listings | M |

### 7.3 Buying and Matching
| ID | Requirement | Priority |
|---|---|---|
| FR-B1 | Buyer enters one item per line and a total budget | M |
| FR-B2 | The site lists matching sellers per item, cheapest first, and includes starter kits that contain the item | M |
| FR-B3 | The site shows the cheapest combined total and whether it fits the budget | M |
| FR-B4 | Optional category filter on the buy list | S |
| FR-B5 | "Use 1st-year starter list" fills a ready-made list | S |
| FR-B6 | Seller name, phone, year and branch are shown on matched results | M |
| FR-B7 | Show contact details only after the seller accepts a connection request | C |

### 7.4 Borrow and Lend
| ID | Requirement | Priority |
|---|---|---|
| FR-L1 | Toggle between "I need to borrow" and "I can lend" | M |
| FR-L2 | Post item, date, start time and end time; end must be after start | M |
| FR-L3 | A borrower is matched with lenders whose window fully covers the requested slot on the same date | M |
| FR-L4 | Contact details of the matched person are shown | M |
| FR-L5 | Return reminder before the slot ends | C |

### 7.5 Alerts
| ID | Requirement | Priority |
|---|---|---|
| FR-N1 | "Save as alert" stores the list, budget and category | S |
| FR-N2 | When a matching listing is added, the saved list's owner gets an alert with the seller's details | S |
| FR-N3 | The nav shows a badge with the unread alert count | S |
| FR-N4 | Users can view and delete saved lists | S |

## 8. Non-Functional Requirements
- **Responsive:** works from 360 px phones to desktops.
- **Performance:** home page loads in under 3 seconds on a normal hostel Wi-Fi connection.
- **Accessibility:** keyboard-usable, visible focus, readable contrast, reduced motion respected.
- **Security:** passwords never stored in plain text (Firebase handles hashing); all user text is rendered as plain text to prevent script injection; HTTPS only.
- **Privacy:** phone numbers are shown only to matched users; users can delete their account and data.
- **Browser support:** latest Chrome, Edge, Safari and Firefox.

## 9. Information Architecture and User Flows
**Pages:** Auth (sign up / sign in), Home (browse), Sell, Buy, Borrow/Lend, Alerts.

**Main flows**
1. *New user:* open site → sign up → home.
2. *Returning user:* open site → sign in → home.
3. *Seller:* Sell → photo, name, category, price → list → appears on home.
4. *Buyer:* Buy → items and budget → results with seller contacts → (optional) save alert.
5. *Borrower:* Borrow/Lend → "I need to borrow" → item, date, slot → lenders shown.

## 10. Database Design (Firestore)
**users** (document id = auth uid): `name`, `phone`, `year`, `branch`, `hostel`, `createdAt`

**listings:** `sellerId`, `item`, `category`, `price`, `condition`, `photoUrl`, `bundle[]`, `status` (active/sold), `createdAt`

**borrowPosts:** `userId`, `type` (need/offer), `item`, `date`, `from`, `to`, `status`, `createdAt`

**wishlists:** `userId`, `items[]`, `budget`, `category`, `createdAt`

**notifications:** `toUserId`, `listingId`, `text`, `read`, `createdAt`

**Security rules (summary)**
- Only signed-in users can read listings and posts.
- A user can create, edit or delete only documents where `sellerId` / `userId` equals their own uid.
- Notifications and wishlists are readable only by their owner.
- Phone numbers are stored in `users` and read only through a match or an accepted connection.

## 11. Acceptance Criteria (examples)
- Opening the site while signed out shows only the sign up page; typing another page's address does not open it.
- Signing up with an existing phone number switches to sign in with the number filled in.
- A listing priced 0 appears under **Free only**.
- Buying "lab coat" with a ₹200 budget lists lab coats cheapest first and shows "within budget".
- A borrow request for 11:30 to 13:30 matches a lender who offered 10:00 to 14:00 on the same date and does not match one who offered 12:00 to 14:00.
- Saving an alert and then listing a matching item creates one unread alert for the buyer.

## 12. Implementation Plan (Frontend)
| Sprint | Deliverable |
|---|---|
| 1 | Wireframes, design tokens (colours, type), project setup, Git repo |
| 2 | Auth pages with form validation and page guard |
| 3 | Sell page, photo upload and resize, home browse with filters |
| 4 | Buy page, matching, starter list and bundles |
| 5 | Borrow/Lend page and slot matching |
| 6 | Alerts and badge; connect Firebase Auth, Firestore and Storage |
| 7 | Testing on real phones, accessibility fixes, deploy |

## 13. Risks and Mitigations
| Risk | Mitigation |
|---|---|
| Fake or outside users | RVCE email verification; report and block option |
| Phone number misuse | Show numbers only after matching or acceptance; allow hiding |
| Low adoption | Launch with seniors' clearance season; share in hostel WhatsApp groups |
| Large photos slow the site | Resize before upload; lazy-load images |
| Matching misses items with different names | Keep keyword matching now; add synonyms (e.g. "calc" and "calculator") later |

## 14. Success Metrics
- Number of registered users and weekly active users
- Listings created and listings marked sold or given away
- Match rate: share of buy lists that return at least one seller
- Borrow requests fulfilled
- Items kept out of waste (listing count, shown to users)

## 15. Future Scope
Seller ratings and trust badges, return reminders, group buying, hostel-block filter, installable app (PWA), WhatsApp connect button, AI photo-to-listing, and admin moderation.