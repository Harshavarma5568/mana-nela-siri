# MANA NELA SIRI — Shared Project Coordination

**Repository:** https://github.com/Harshavarma5568/mana-nela-siri  
**Default branch:** `main`  
**Frontend branch:** `feature/hari-frontend-v2`

## 1. Team ownership

### Manikanta — Frontend lead
Work on `feature/hari-frontend-v2` and frontend-only files:
- Premium homepage and brand presentation.
- Product catalogue and product detail/gallery UI.
- Cart and checkout experience.
- Guest checkout without OTP.
- Address entry and confirmation UI.
- Shipping charge display from the backend API.
- Razorpay payment UI, order confirmation, packing animation and tracking UI.
- Responsive layouts and frontend accessibility.

Design mobile-first for customers and desktop-first for admin. Preserve the existing premium branding, UI, animations and both cinematic introduction files (`src/components/CinematicIntro.tsx` and `src/components/cinematic-intro.css`).

### Co-founder - Backend lead
Own backend and integration work on a separate feature branch:
- API architecture and implementation.
- Database schema, migrations and data integrity.
- Product and inventory APIs.
- Checkout, order and payment processing.
- Razorpay integration, verification, webhook processing and refunds.
- India Post shipping calculation and validation.
- Automated tests, security and deployment.

## 2. Non-negotiable project rules

1. Never push directly to `main`; use feature branches and pull requests.
2. Manikanta must not modify `backend/`, Prisma schema, backend configuration or production settings.
3. Backend work must not overwrite frontend files owned by Manikanta without coordination.
4. Preserve existing work. Before major edits, create a backup; never delete or overwrite unrelated backups.
5. Do not invent product prices, bottle sizes, product specifications or product photographs. Client-supplied data is authoritative.
6. Do not expose secrets, API keys, OTPs, payment credentials or production environment files in Git.
7. Keep local development isolated. Do not stop, reconfigure or interfere with other projects or servers.
8. Review and test pull requests before merging.

## 3. Master product specification

These decisions supersede earlier conflicting requirements. They describe the target product. Section 6 records implementation status.

### Business and experience

AETERNA WEBSITES agreed a development quotation of INR 5,000 for MANA NELA SIRI. Plan for a small store with rare peaks of about 10 simultaneous customers and a future catalogue of roughly 30–40 products. Serve the storefront and admin panel on the same official domain, mananelasiri.in (purchase pending).

Combine premium traditional Indian heritage with futuristic design. Preserve the three-second cinematic intro of a Basava bull rotating a wooden chekku oil mill. Optimize animation and imagery for mobile, respect reduced motion and provide SEO-friendly product pages. Keep mobile-first ordering simple for Instagram visitors, with guest checkout and no customer OTP. Design admin for desktop first.

Brand palette — `#E1D9B8`, `#C4AC9D`, `#775D38`, `#F0B505`, `#9E472A`, `#3A281E`, `#F7F2E7`.

Official profiles are [Instagram](https://www.instagram.com/mananelasiri/) and [YouTube](https://youtube.com/@mananelasiri). The heritage section and customer footer share `src/socialLinks.ts`. Future owner settings must validate HTTPS destinations against the corresponding platform hosts before publication. No social embeds or tracking scripts are required.

### Initial catalogue

Temporary demo prices in INR only. The client has not approved production prices or confirmed which variants are available.

| Product | 1L demo | 2L demo | 5L demo |
|---|---:|---:|---:|
| Sunflower Oil | 320 | 640 | 1600 |
| Groundnut Oil | 350 | 700 | 1750 |
| Kusuma Oil | 400 | 800 | 2000 |
| Coconut Oil | 450 | 900 | 2250 |
| Sesame Oil | 420 | 840 | 2100 |

The team configures the initial catalogue. The owner can then manage products and categories independently, including future categories such as honey. Remove unsupported 500ml options and labels from both interfaces in a later implementation phase.

Each variant has independent price, SKU, stock, packed weight and availability. Never derive prices from another size or infer weight from volume. Confirm actual packed weights, availability, client photographs and prices before launch. Use backend APIs for production product data. Preserve original order prices when the catalogue changes and archive products linked to historical orders instead of deleting them.

### Commercial rules and dispatch

Accept prepaid online orders only. Exclude COD, EMI, discounts, coupons and promotional offers. Charge shipping on every order regardless of subtotal. Reserve stock for five minutes, release unpaid reservations at expiry and prevent overselling and duplicate order processing.

Dispatch only at the counter of Autonagar Post Office, Hyderabad, Telangana, PIN 500070. No doorstep pickup. This is a dispatch point, not a warehouse address.

Use only contractual India Post rates. The backend must use actual packed parcel weight including packaging and verified destination classification. Never guess a zone from a PIN prefix. Display both available services with their calculated charges. If required inputs are missing, report the issue and block checkout until a valid quote is available.

The tables below transcribe the supplied chart in INR. They have not been independently verified. Before production, verify contractual eligibility, official destination zones, taxes and extra charges, additional weight rounding, parcel limits, oil packaging and postal acceptance rules.

#### Standard — India Post Parcel

| Weight | Local | Within state | Zone/Metro | Other states |
|---|---:|---:|---:|---:|
| Up to 500g | 27 | 31 | 34 | 35 |
| 501–1000g | 31 | 44 | 51 | 57 |
| 1001–1500g | 36 | 58 | 70 | 80 |
| 1501–2000g | 45 | 80 | 100 | 115 |
| 2001–3000g | 57 | 100 | 125 | 145 |
| 3001–4000g | 69 | 120 | 150 | 175 |
| 4001–5000g | 81 | 140 | 175 | 205 |
| Additional kg | 15 | 20 | 25 | 30 |

#### Express — Speed Post Parcel

| Weight | Local | Within state | Zone/Metro | Other states |
|---|---:|---:|---:|---:|
| Up to 500g | 28 | 36 | 40 | 47 |
| 501–1000g | 31 | 49 | 65 | 71 |
| 1001–1500g | 36 | 64 | 110 | 150 |
| 1501–2000g | 45 | 89 | 140 | 190 |
| 2001–3000g | 57 | 111 | 190 | 250 |
| 3001–4000g | 69 | 133 | 235 | 305 |
| 4001–5000g | 81 | 156 | 275 | 350 |
| Additional kg | 15 | 25 | 60 | 65 |

### Payments and exceptions

Use the client's Razorpay merchant account in Test Mode for development and demonstrations. Enable Live Mode only after production approval. Subject to merchant eligibility, support UPI, dynamic QR, shareable payment links, credit and debit cards, net banking and supported wallets. Excluding Pay Later/BNPL is proposed and awaits explicit confirmation.

The server calculates totals, verifies payment signatures and webhooks, and processes events idempotently. Keep sensitive credentials out of frontend code. Verify payment link expiry compatibility with the reservation window. Reconcile delayed payments against stock before fulfilment. Never rely on browser callbacks or storage for payment confirmation.

Provide no customer-facing return, exchange or refund portal. Preserve statutory consumer rights. Handle duplicate payments, failed fulfilment and other payment exceptions through internal reconciliation.

### Fulfilment and notifications

Only verified paid orders enter fulfilment. Progress through payment confirmed → awaiting packing → packing → ready for dispatch → dispatched → in transit → delivered. The owner enters the India Post consignment number. If automation is unavailable, provide an official tracking link and manual status updates. Never fabricate delivery states. Allow account-free tracking with server-verified access that prevents disclosure to other customers. Agree the guest access mechanism before integration.

After verified payment, automatically notify the authorized owner through an official supported WhatsApp integration. Include the order number, customer name and mobile, delivery address, variants and quantities, shipping service, product subtotal, shipping charge, total and payment confirmation. Record delivery status for the notification, retry safely and suppress duplicates. Notification failure must leave the paid order valid.

### Owner administration

Use one securely authenticated owner account with backend authorization. No employee accounts or complex permissions at launch.

- Dashboard, delivered order counts, sales reports and CSV export.
- Products, categories, images, independent variant prices, inventory and stock adjustments.
- Current and historical orders, customer order history, packing and dispatch.
- Shipping tariffs, payments, settlements and WhatsApp notification status.
- Business and SEO settings and an audit history of important changes.

### Architecture and operations

Keep React, TypeScript and Vite with Node.js, Express, Prisma and PostgreSQL. Maintain a lightweight modular application without microservices, Kubernetes or unnecessary enterprise infrastructure. Use managed hosting independent of developer laptops, optimized product images, automated backups and basic monitoring. Minimize recurring costs while protecting payment reliability. Hosting providers remain undecided.

## 4. Integration inventory and required contracts

Source review at `784dd4b` covers mounted Express routes and services only. Runtime behavior and production readiness remain unverified. Manikanta owns the API client, input and display states. The co-founder owns backend validation, persistence, authorization and provider integrations. Exchange INR amounts as integer paise and format them centrally for display.

| Area | Existing backend evidence | Required handoff and gaps |
|---|---|---|
| Catalogue | `GET /api/products` and `GET /api/products/:slug` | Bind list and detail views to categories, slugs, images, SEO data and variants with IDs, SKUs, pack labels, independent prices and availability. Confirm stock visibility and owner-only weight editing. |
| Shipping | `GET /api/shipping/check/:pincode` reads one stored PIN fee | Send confirmed destination and variant IDs with quantities. Return service IDs, charges, restrictions and only carrier-supported estimates. Add packed-weight pricing and verified zones. |
| Checkout | `POST /api/checkout` accepts contact, address, PIN and variant quantities with `Idempotency-Key`. It snapshots prices and adds the PIN fee. | Add selected service and revalidate the quote. Return order reference, line totals, subtotal, shipping, total, reservation expiry and payment initiation data. Handle stock and price changes explicitly. |
| Inventory | Five-minute reservation and expired-stock release functions exist | Confirm scheduled release execution and test concurrent checkout, retries and late captures. Display expiry using server time. |
| Payment | `POST /api/webhooks/razorpay`, payment services, webhook worker and refund logic exist | Agree payment initiation, QR/link expiry, signature verification and secure status retrieval. Return pending, verified or failed outcomes and reconciliation state. Keep webhooks server-side. |
| Tracking | No guest tracking route found | Define access proof and return only authorized order status, consignment number and official tracking URL. |
| Admin and alerts | No mounted owner or WhatsApp management routes found | Define owner session, catalogue and stock mutations, order transitions, consignment entry, tariff and settings updates, reports, exports, settlement and audit reads, notification status and safe retry results. |

Before connecting any screen, both leads must approve methods, paths, request and response JSON examples, session requirements, validation, safe error codes, loading, empty and failure states, and implementation and test status. Record agreed schemas here. Keep customer data and credentials out of logs and errors.


## 5. Git workflow

### Manikanta
```powershell
git switch feature/hari-frontend-v2
git pull origin feature/hari-frontend-v2
# make frontend changes and test
git add <specific-frontend-files>
git commit -m "Build <frontend feature>"
git push origin feature/hari-frontend-v2
```
Then open a pull request from `feature/hari-frontend-v2` into `main`. Do not stage backup files or unrelated changes.

### Co-founder (backend lead)
Use a separate branch, for example `feature/backend-shipping`. Commit only intended backend changes and open a pull request into `main`.

### Integration
- Keep PRs focused and describe changed files, tests and known limitations.
- Review the diff before merging.
- If both branches need the latest `main`, coordinate first and merge/rebase deliberately; do not force-push shared work.
- After merge, each developer fetches and updates their own branch.

## 6. Shared status board

Update this section whenever work changes. Use ISO dates (YYYY-MM-DD).

### Phase 3 frontend checkpoint (2026-12-26)

Frontend implementation is complete through `52ee10d` on `feature/hari-frontend-v2`. [PR #3](https://github.com/Harshavarma5568/mana-nela-siri/pull/3) remains a draft. The storefront includes catalogue browsing, variant selection, cart persistence and API adapters. The separate owner workspace includes catalogue, inventory, order, report and settings views. These interfaces still require verification against the backend contracts in section 4.

Only development builds enable simulated checkout, local order creation, mock shipping and payment previews, and the mock owner workspace. Production can display the sample catalogue and cart with commerce mode unset or `demo`. Checkout is unavailable in both cases. Direct navigation, stale history and form submission cannot create demo orders or show simulated confirmations. API mode retains its checkout restrictions. Production owner access remains locked.

Latest reported validation at this checkpoint included 248 passing unit tests across 19 files, lint, formatting, TypeScript and successful production builds with commerce mode unset and set to `demo`. Chrome regressions passed for development checkout, production restrictions, direct navigation, history, stored data, catalogue, cart, owner isolation and logo requests. These local checks do not establish hosted CI status or live provider readiness.

| Area | Owner | Current state and next verification |
|---|---|---|
| Brand and intro | Manikanta | Customer theme and product discovery updated. Chrome viewport and reduced-motion checks passed. Phase 2.7 uses muted Basava footage (2.3 s) and the original logo (0.7 s). See [validation notes](frontend-validation.md). |
| Catalogue and cart | Manikanta | Variant selection, independent demo prices and [versioned migration](catalogue-contract.md) implemented. Verify real inventory against the API. |
| Checkout and shipping | Both | Development preview only. Verify both shipping services, weight boundaries, PIN restrictions and reservation expiry. |
| Payments and orders | Both | Development simulation and browser history only. Test verification, duplicates, late events and reconciliation in Razorpay Test Mode. |
| Admin and notifications | Both | Development owner preview only. Verify server authorization, persisted edits, reports and WhatsApp delivery retries. |
| Packing and tracking | Both | Packing animation unverified. Test transitions and unauthorized guest access. |

### Phase 4 entry criteria and integration sequence

Start each integration when both leads have approved its section 4 contract and the backend lead has provided a test endpoint, safe test data and the required access. Record open gaps and test results here before enabling dependent flows.

1. Connect catalogue and cart to server prices, variant IDs and availability. Recheck saved carts against current inventory.
2. Verify PIN eligibility and packed-weight shipping quotes. Revalidate totals and service selection during idempotent checkout. Test reservation expiry and concurrent orders.
3. Exercise Razorpay in Test Mode. Verify server-side signatures, webhook delivery, retries, late captures and refunds. Show payment success only from verified server status.
4. Verify owner authentication and authorization before enabling reads or writes. Connect fulfilment, guest tracking with access proof, reports and settings. Complete WhatsApp business verification and test notification delivery and retries.
5. Before production release, verify staging journeys, access controls, customer data protection, provider configuration, monitoring and rollback. Require passing CI and reviewed PR approval. Shipping, Razorpay, WhatsApp and production deployment remain pending.

## 7. Decision and handoff log

Add new entries at the top. Include date, decision, owner and affected files/API.

| Date | Decision / update | Owner | References |
|---|---|---|---|
| 2026-12-26 | Restricted demo checkout to development and corrected Vite base handling for the logo preload and favicon. | Manikanta | `52ee10d` · `src/App.tsx`, `src/navigation.ts`, `src/navigation.test.ts`, `index.html` |
| 2026-12-26 | Removed obsolete storefront demo administration. Retained the separate development owner workspace. | Manikanta | `da7003b` · storefront administration |
| 2026-12-25 | Phase 2.8 added browser history, guest validation, demo order details and noindex metadata. | Manikanta | [Customer journey](frontend-validation.md) |
| 2026-12-24 | Phase 2.6 introduced a mobile-first storefront theme and shared product cards. Admin retains its existing theme. | Manikanta | [Storefront checks](frontend-validation.md) |
| 2026-12-24 | Phase 2.5 verified demo interactions in Chrome and fixed control names, focus, target sizes, contrast, reduced motion and favicon loading. | Manikanta | [Browser checks](frontend-validation.md) |
| 2026-12-24 | Phase 2.4 integrated demo variants and versioned browser storage. Legacy keys retained. | Manikanta | [Migration notes](catalogue-contract.md) |
| 2026-12-24 | Phase 2.3 recorded five oils, fifteen demo variants and API gaps. Legacy browser flows remain unchanged. | Manikanta | [Catalogue contract](catalogue-contract.md) |
| 2026-12-24 | Master specification supersedes earlier commercial terms. Every order requires shipping charges and online prepayment. Recorded integration gaps and Phase 2.2 checks. | Team | Sections 3, 4 and 6 |
| 2026-12-24 | Phase 1 supersedes the 1L-only decision. Confirmed ownership, capacities, guest checkout, shipping, stock reservation, Razorpay and design requirements. | Team | Sections 1–6 |
| 2026-12-23 | Superseded on 2026-12-24. Initial launch confirmed: 1-litre bottles across all five oil varieties. | Team | Product catalogue / shipping |
| 2026-12-23 | Initial shared coordination document created. | Team | `docs/MANA-NELA-SIRI-project-coordination.md` |

## 8. How to use this document across ChatGPT tabs

Each ChatGPT conversation is separate and does not automatically share live context with the other. Both leads should:
1. Read this document at the start of a work session.
2. Update the status board and decision log through a reviewed Git commit / pull request.
3. Share the relevant commit or PR link in the other ChatGPT tab when a handoff is needed.
4. Treat the repository and merged decisions as the shared source of truth.

**Last updated:** 2026-12-24

### Phase 3.7.6 owner reports and settings

Development preview only. Reports group verified captures by India date and Monday week. Gross merchandise excludes separate tax and shipping. Average order value uses gross merchandise per paid order. Fulfilment shows current stages for those orders. Inventory shows current non-archived stock. CSV amounts use integer paise and omit customer details.

The ledger has no refund feed. Net collections require complete verified processed refunds linked to captures. Net merchandise also requires allocation. No tax estimates are made. Settings live in one preview session only. No production writes, payments or messages are enabled. Razorpay webhook delivery and WhatsApp business verification remain pending.

### Phase 4.11.3 / 4.11.5 guest payments

For local Razorpay test mode, use the existing inventory worker and isolated PostgreSQL database at `127.0.0.1:5435/mns_integration`. Serve `http://127.0.0.1:5175/mana-nela-siri/` with `VITE_COMMERCE_MODE=api` and `VITE_API_BASE_URL=http://127.0.0.1:4005`. Set backend `PORT=4005`, `CORS_ORIGIN=http://127.0.0.1:5175` and `RAZORPAY_CHECKOUT_METHODS=upi,card,netbanking`. Supply backend-only `RAZORPAY_KEY_ID` (test prefix), matching `RAZORPAY_KEY_SECRET` and a stable random 64-hex-character `GUEST_PAYMENT_SECRET`. Enable only methods supported by the test account.

Recover uncertain reservations in the same dialog. After gateway launch, check status on the original order. Closing or refreshing loses guest access. Only backend-confirmed allocated captures count as paid. Live orders never use the development simulation.

Provider verification remains pending. Check method visibility, mobile UPI intent without QR, dismissal, failed payments, delayed capture and expiry. Confirm allocation and stock consumption once per order. Webhook delivery requires separate verification.

### Phase 4.11.4 / Live owner administration

Use the Phase 4.11.3 local API configuration and the approved backend owner origin matching http://127.0.0.1:5175. Open http://127.0.0.1:5175/admin. API mode takes precedence over the development mock flag. The server owns the HttpOnly session cookie. The client keeps CSRF in memory and locks at the expiry reported at login or restoration. Reload to restore a still-valid session. Password changes end the session.

The dashboard reads catalogue and stock counts. Orders, payments, shipping, messaging, reports and business settings remain outside this live UI. Product images are limited to existing optimized files. Uploads are disabled. Publication requires a visible category, description, image with alt text and an enabled variant with measured weight and dimensions. Stock history shows owner adjustments in pages of 25, filtered within each page. Refresh for new reservations. Retry an uncertain adjustment unchanged in the same dialog to reuse its key and revision. After a conflict, reload and reconcile against history before submitting again.

Browser acceptance remains pending on the isolated database.

1. Sign in with the existing owner, reload, check real counts, keyboard navigation and mobile layout. Verify no preview controls or application storage of credentials.
2. With approved test records, create a category and draft, choose an image, set alt text and enter actual variant measurements and prices. Verify publication, editing, unpublish, republish and archive on disposable records only.
3. Compare reserved, physical and available units. Check adjustment history, interrupted retry and stale edits across two tabs. Confirm one movement per successful adjustment.
4. Verify expiry, sign-out and reload hide private content. Leave the existing password unchanged. Test password changes only in automated fixtures.

The Windows bootstrap keeps hidden prompts and cancels on Ctrl+C or EOF. No second owner is required. Synthetic prompt tests passed. Interactive provisioning was intentionally skipped. The local runner could not load tsx due to a Windows user lookup error. Compiled owner suites passed 33 of 111 tests with 78 HTTP fetch failures under restricted loopback access.

## Phase 4.11.5 through 4.11.7 ? integration worktree

The dashboard and Orders use authenticated operations snapshots. Only the server-selected queue offers advancement. Search and status filters run on the server. Eligibility is evaluated after pagination, so an empty page can have a next page. All orders and full detail are read-only. Drag or use the move button for the next column. Packing uses the server timestamp and IST business date. Optionally enter actual measurements at packing. Dispatch requires an India Post identifier. Confirm delivery with the recipient or carrier before marking delivered. Tracking is manual. Conflicts require a fresh snapshot. For an interrupted write check history before resubmitting, especially payment notes which are append-only. Review notes never settle a payment. WhatsApp retry queues only. Keep outbound workers and external payment processing disabled.

Reports apply inclusive IST dates and show inventory as of retrieval. Stock preferences filter the on-screen report only. CSV files use authenticated server exports and can contain private records. Net totals remain unavailable without complete refund data. Public settings publish store name, contact information, profiles, homepage text and metadata. Internal policy text does not change checkout rules. Production requires explicit API mode and HTTPS except on loopback. Guest access remains in memory and ends on reload, checkout closure or token expiry.

### Acceptance on an isolated database

1. Sign in at /admin, reload, compare the dashboard and Orders, search and filter across pages. Compare paid, expired, unpaid, unallocated and disputed fixtures. Check blocked cases have no advance button.
2. Keep a corresponding authorized guest checkout open. Advance a paid test order from awaiting packing through packing, ready for dispatch, dispatched, in transit and delivered. Enter measured dimensions, grams and a test India Post reference. Verify stale edits in a second tab fail, double clicks record one event and guest confirmation and tracking refresh match the owner record.
3. Review a payment, compare audit actions, inspect notification delivery history and queue an eligible retry with sending disabled. Compare reports against known records, check date boundaries and all five CSV exports. Verify empty and unavailable states.
4. Edit disposable settings, verify storefront text, metadata and links after reload. Check stale settings, session expiry, unauthorized routes, sign-out and mobile navigation.

Frontend suite passed 289 tests. Lint, format, TypeScript and API production build passed after corrections. Final focused rerun passed 40 tests. Backend compiled successfully. Windows user lookup blocked tsx. Compiled tests with test module references adjusted to JS passed 77 of 185. All 108 failures reported fetch errors and an independent loopback probe returned EACCES. HTTP and browser acceptance remain pending. No deployment or service restart.

## Phase 5 ? consolidated acceptance at bf000b3

Run from the integration root in local PowerShell outside the restricted runner. Do not restart services. Record pass, fail or blocked per step. Keep credentials, request bodies, exported customer data and cookies out of evidence.

1. Verify the active backend launch configuration privately. Its effective database must be 127.0.0.1:5435/mns_integration. With an authorized PostgreSQL client connected to that endpoint, run SELECT current_database(), current_user; and confirm the backend connection in pg_stat_activity for that database. Confirm payments and outbound WhatsApp are off. If the process target cannot be established, stop before login or mutations. Readiness alone does not prove isolation.
2. Run node docs/phase5-acceptance.mjs using Node 22. The script checks readiness, both HTML entry points, settings, published products and anonymous denials. Exit code 0 means HTTP checks passed only. Investigate any failure before continuing.
3. Open http://127.0.0.1:5175/mana-nela-siri/ and its admin subpath in a clean browser profile. Preserve Console and Network across reloads. Check 1440 x 900 and 390 x 844, keyboard navigation, dialogs, menu, scrolling, image loads and back links. Investigate unexpected errors, failed requests or calls outside the configured origins. No sample controls should appear.
4. Check anonymous admin opens sign-in. Use the existing owner, reload and verify restoration. Open another admin tab, sign out there and return to the first. Expect a session check and locked workspace. Repeat after natural expiry. Verify no credentials in app storage. Sign in again for remaining steps.
5. Use a unique PHASE5-TEST-<timestamp> name and SKU prefix. Save a draft in an existing visible category, edit description and image alt text, add two enabled synthetic variants with distinct test prices and dimensions. Publish, unpublish and republish. Refresh the public listing and detail after each change. Never change existing products or categories.
6. Open the same test SKU adjustment in two tabs. Receive 5 units with a test reason and double-click submit. Verify one movement and a balance of 5. Submit the stale second edit, expect conflict and no second movement. Refresh and compare physical, reserved and available quantities. Stock the second test variant separately.
7. Select each test variant, compare price and SKU, change cart quantities and remove one line. Try an invalid PIN then a serviceable test PIN, compare available shipping choices and review totals. Use synthetic address and contact fields only. Double-click reserve once and verify a single reference and stock hold. Do not initiate payment. Confirm the unpaid reference is read-only in All orders and absent from the paid queue. Wait for normal expiry and stock release.
8. Check order search, filters, details, payment history, review choices, packing, dispatch and tracking controls using existing authorized records only. Do not advance real orders, record reviews or generate captures. If no suitable paid test order and guest access exist, mark those paths blocked. Check WhatsApp history and retry eligibility without requeueing.
9. Apply today and an empty date range in Reports. Compare sales, payment totals and current inventory. Download all five CSVs to a private location and inspect headers, quoting and formula escaping as text. Check audit entries. Compare settings with storefront contact text, homepage, title and social destinations. Leave shared settings unchanged.
10. Even on failure, locate only the exact test product and archive it once reservations release. If blocked, unpublish and record its reference for follow-up. Confirm public removal, unchanged existing products and logout. Reopen admin and verify access denied.

Sandbox run: HTTP EACCES and browser host unavailable. No database identity or live workflow verified. The HTTP script passed syntax checking only. Fixed session revalidation on tab return. All 293 frontend tests passed, lint and API production build passed. Selected preview strings absent from built JavaScript.

## Guest order history

Apply migration 20261226040000_guest_history and regenerate Prisma Client before using the updated backend. No historical credentials are backfilled. Existing customers need an active confirmed checkout or a previously saved private link.

The API storefront saves only the order number and a read-only bearer in origin-local storage after confirmation. POST /api/orders/access requires the original payment proof and a confirmed, reconciled order. Payment access still ends 24 hours after reservation expiry. The separate HMAC domain binds history access to one unique order number for 180 days from allocation. POST /api/orders/history checks the signature, expiry, revocation and current order eligibility. Never reuse order numbers.

Authorized database operators can permanently revoke history and prevent reissue by setting Order.guestAccessRevokedAt to the current timestamp for the verified order. Local removal leaves other devices, links and backend records intact. Expired entries remain removable.

Use HTTPS. Treat copied links as secrets. The storefront consumes and strips the fragment before render. Keep analytics, session replay and request logging away from fragments, authorization headers and response bodies. Browser users and scripts running on the storefront origin can read saved grants. Avoid untrusted scripts. No payment proof, address or contact data belongs in saved history.

### Structured guest delivery address

Available shipping quotes supply city and state for the selected PIN. Both review and reservation require the matching city, state and pincode plus house (number or home description), street and locality. Landmark is optional. The existing first address line stores house and street, and the second stores locality. Historical orders need no conversion. Use matching frontend and backend versions for this checkout contract.

### Integration stabilization and acceptance

See [the stabilization report](integration-acceptance.md) for launch requirements, the verification boundary and outstanding acceptance work. Preserve the approved policy outside Git when replacing the old process. The live health route now identifies the structured address contract.

### Phase 5 business rules

See [Phase 5 completion and authorized workflow](phase5-completion.md) for the pending catalogue migration, postal import, acceptance evidence and commercial decisions. Pair the frontend and backend releases. No live migration or payment was run in this batch.

### Owner Web Push

See [background alert setup and acceptance](admin-push.md). The push migration needs approval before application. Provision the same VAPID signing key for the API and notification worker and verify real devices before rollout.
