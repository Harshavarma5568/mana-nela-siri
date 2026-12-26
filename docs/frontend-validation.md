# Frontend validation

## Phase 3.7.5 payment and owner notification preview

Development owner mode only. Search the synthetic Razorpay ledger by payment, gateway order or store reference. Exception amounts are verified gateway observations, never additional sales. The owner WhatsApp preview shows synthetic delivery details in memory. Test Conflict, Error and Lost response on the failed message. Retry appends one queued event. Filtering by Failed then hides it. Refreshing the browser resets the session.

Before enabling production, agree an owner-only GET `/admin/payments` with transaction history, INR paise, server timestamps and exception reasons. Enforce backend authorization, session expiry, CSRF protection and audit on reads and retries. Independently verify signed Razorpay events, capture, currency, amount, order identity and reservation before releasing fulfilment. Reconcile late, duplicate and inconsistent captures separately.

Use the official WhatsApp Cloud API from a backend worker only. Configure the business account, sender phone ID, protected credentials, verified opted-in owner recipient and approved utility template with reviewed variables. Use an authenticated admin reference without guest proof, customer data or bearer tokens in URLs. Review data minimization, lawful disclosure and retention before sharing addresses or phone numbers. Restrict recipient changes and redact payloads from logs, analytics and error reports.

Create one durable outbox entry per verified paid order and notification purpose. Delivery failures must leave payment and fulfilment intact. Mount the handoff notification endpoints with version checks and durable retry keys. Lock jobs, reconcile ambiguous timeouts against provider IDs before resending, verify and deduplicate signed delivery webhooks and reject stale status regressions. Use capped backoff with jitter for transient failures, audit attempts and escalate exhausted or permanent failures. No browser delivery or live provider connections.

## Phase 3.7.4 orders and shipping preview

Orders expand the fictional dashboard week into synthetic paid snapshots. Only verified captured payments with clear reconciliation are eligible. Imported sample stages are starting points, not carrier events. Advance one step at a time using a dated source note. Enter a unique sample consignment, dispatch date and independently measured whole grams including packaging for dispatch at the Autonagar 500070 counter. Print previews are marked as samples. No real tracking feeds or notifications are connected.

Shipping starts with the [coordination chart](MANA-NELA-SIRI-project-coordination.md) in INR. Save a changed positive matrix with a reason to append an in-memory version. Earlier versions and order totals stay fixed. Neither service is quoted here. Contractual eligibility, destination zone mapping, taxes and extra fees, additional-weight rounding, parcel limits and oil packaging acceptance require verification. Never derive a zone from the PIN or weight from capacity.

Exercise conflicts and lost-response retries with Next save. Before live use agree authenticated owner order, shipment and tariff contracts, server-side payment and stage enforcement, authoritative carrier evidence, version checks, durable idempotency and audit records. No live writes are enabled.

## Phase 3.7.3 owner inventory preview

Open Inventory or choose Save and manage variants in a product form. All stock is synthetic, seeded from demo inventory and existing dashboard examples. No customer or live inventory data is read. Existing weights remain unknown and variants disabled in this preview until explicitly configured. Enter capacity in ml, measured packed weight including packaging in grams and each independent price in whole paise. New variants start at zero stock. The initial alert threshold is four available units, equivalent to the original below-five rule.

Physical stock equals available plus reserved. The adapter accepts available as already net of holds. Adds and reductions use positive units. Corrections set a physical count including reservations. Check mandatory reasons, zero and low stock, duplicate SKUs, archive restrictions, revision conflicts and retry keys. The movement history belongs only to this owner preview and clears on refresh or session end.

Before connecting GET /api/admin/inventory, variant writes or POST /api/admin/inventory/adjustments, agree stock semantics, version and idempotency contracts, authorization, measured weights, units and limits. Require atomic server-side reservation checks and immutable movements with actor, timestamp and before/after quantities. The local preview is not an audit system.

## Phase 3.7.2 owner catalogue preview

Use the owner preview below. Products and Categories share an isolated in-memory catalogue until refresh, session end or a scenario change. Five copied demo oils start as drafts with the existing fifteen variant IDs. The Empty scenario starts without categories. Select Next save to simulate a conflict or transient failure. Review stale edits before discarding them and reloading. No data is sent to a server.

New products require a name, unique slug and category. Preview publication additionally requires a visible category, description, image and alt text for every image. SEO fields are optional. Publication affects sample content only and never enables sales. Variant and stock previews remain separate from publication. Archive preserves identifiers and references. Hide unused categories instead of deleting them. Unpublish or reassign published products before hiding their category.

Preview images stay in memory. JPEG, PNG and WebP files up to 5 MiB each require matching signatures and successful decoding. Agree upload limits and server-side validation, sanitization, owner authorization, immutable order snapshots, revision conflicts and publication rules before live integration.

## Phase 3.7.1 owner dashboard

Set VITE_OWNER_MODE=mock in the development process and open /admin or /mana-nela-siri/admin. All metrics are synthetic for one sample week. The preview starts an in-memory owner session for 15 minutes. Use Scenario to test empty, denied, expired and transient-error states. End preview clears access. Payments, Notifications, Reports and Settings remain navigation placeholders. The existing demo admin stays separate.

Without the explicit development flag the route denies access. Verify the production build with the flag set and confirm the preview is absent. Vite development and preview servers rewrite /admin internally. The eventual host needs an equivalent HTML fallback preserving the requested path and current asset base.

No owner credentials or tokens are collected. Before enabling production, agree the single-owner login, session and logout contracts in the API handoff, backend authorization per request, secure cookie and CSRF handling, server expiry, revocation, audit and dashboard definitions. Route checks are presentation only. Never authorize with client flags or browser storage.

## Phase 3.6 order and tracking preview

Choose Capture confirmed in the simulated payment backend and check status. A second protected read must match the captured reservation, purchased variants, shipping and totals before confirmation. The bottle illustration never advances fulfilment. Check reduced motion and each of the six explicit fixture stages, pending, unavailable, error and retry. The sample consignment is inert. The [India Post site](https://www.indiapost.gov.in/) opens without sending order data or a consignment number.

- Guest access remains provisional. The development mock binds a random in-memory proof to one session and order. Closing the dialog discards access. Before integration agree a server-issued, order-scoped, revocable, short-lived guest session with secure HttpOnly cookies, appropriate SameSite policy, rate limits and private no-store responses. Define secure recovery without OTP. Never authorize by order number alone or expose proofs in URLs, logs or browser storage.
- Both GET /api/orders/:orderNumber and GET /api/orders/:orderNumber/tracking require server-side authorization on each read. Confirm captured payment, reconciliation, immutable receipt, service, shipment status, carrier, consignment format and update time contracts. Agree dispatch transitions, authorized owner entry and verified carrier updates. Keep unknown tracking pending and never infer delivery or estimates from elapsed time.
- The backend must enqueue owner WhatsApp notifications after verified capture only. Agree an authorized owner recipient, consent, approved provider and template, minimum necessary order and dispatch details, server-only credentials, deduplication by order and event, retries and delivery auditing. Notification failures must preserve paid orders. No messages are sent in this preview.

## Phase 3.5 payment preview

Use the development guest preview and start a simulated reservation. The in-memory provider has no SDK, external payment URL, card input, payment network call or payment persistence. The QR icon is intentionally non-scannable. The copy action writes only a non-working payment.invalid URL with a random mock reference. No payment is sent. Closing the dialog discards all mock state.

Exercise all four Checkout methods, dynamic QR and payment links. Select Lost initiation response before starting and retry. The same key must replay a single mock obligation. Change the mock backend scenario and check status. Pending, authorization, failed or cancelled results never confirm. Only a matching captured response with a confirmed order and clear reconciliation can show simulated confirmation. Check expiry and late capture separately. Never initiate another payment to resolve an uncertain result.

### Before any Razorpay integration

- Agree authenticated guest access and quote-bound reservations. The [API handoff](api-contract-handoff.md) still needs approved POST /api/payments/razorpay/order and POST /api/payments/razorpay/verify contracts, GET /api/orders/:orderNumber recovery, QR and link creation, expiry and cancellation contracts, and a signed POST /api/webhooks/razorpay receiver and reconciliation worker. Mock fields and status names are provisional. Browser callbacks may request verification only.
- The backend must bind idempotency to an unpaid reservation, resolve its INR amount and order identity, verify signatures against server records, fetch capture status and deduplicate events before atomic fulfilment. Reconcile out-of-order events, expired stock holds, duplicate payments and late capture. See [Checkout integration](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) and [webhooks](https://razorpay.com/docs/webhooks).
- Confirm client merchant eligibility in Test Mode for UPI, cards, net banking, wallets, single-use fixed-amount QR and links. Disable EMI, COD, partial payments and unapproved methods. Configure capture policy, domains, signed webhook delivery and separate server-side credentials. Never ship secret keys. Check payment expiry against the five-minute hold. Razorpay documents a [15-minute link expiry constraint](https://razorpay.com/docs/api/payments/payment-links/create-standard/) in some cases. Keep incompatible channels disabled.
- Run Test Mode end-to-end checks for interrupted retries, forged callbacks, authorization without capture, invalid signatures, webhook replay, concurrent submissions, reservation release, late settlement and recovery before seeking live approval. These checks cannot be established by this preview.

## Phase 3.4 guest checkout preview

Use API mode with the development shipping mock below and a populated fixture catalogue. Select a simulated service, open the guest preview and use fictional details only. No OTP or payment is involved. Customer input and retry state live only in the modal. Closing it discards the attempt and requires a new quote. Production checkout remains disabled.

The provisional in-memory review and reservation source rechecks catalogue GET data and simulated shipping. No customer details leave the browser. Review uses validated INR line amounts, shipping, tax and total from the mock. Verify unchanged retries reuse one key, edits require review, conflicts require a bag refresh and the simulated hold expires independently of the quote. A replay returns the original expiry with updated server time.

Live integration requires an approved review contract, quote-bound checkout with idempotent retries, verified server time and status values, actual five-minute reservation release, concurrency tests and guest access controls. No real reservation or release is tested here.

## Phase 3.3 shipping foundation

In API mode the bag validates delivery PINs locally. Production has no quote transport and checkout stays disabled. The existing single-fee PIN route cannot confirm serviceability. Set VITE_SHIPPING_MODE=mock only in development and restart Vite for a labeled in-memory simulation. No PIN or quote is persisted. Change the PIN or quantities during a check, retry, switch services and wait one minute for expiry. Check unavailable services and malformed responses with fixtures.

The provisional adapter expects success with data containing a matching destination PIN string, UTC serverTime and one option each for standard (India Post Parcel) and express (Speed Post Parcel). Available options need distinct quote IDs, positive integer paise, UTC expiry and null unavailableReason. Unavailable options need a reason and null charge, ID and expiry. Confirm this shape and service IDs with both leads before wiring a transport.

Only the backend can verify contractual rates, zones and actual packed weight including packaging for counter dispatch at Autonagar 500070. No pickup, free shipping or offers. Send only the destination PIN and variant IDs with quantities. Revalidate the selected quote and destination at checkout when approved.

## Phase 3.2 API bag

API mode stores variant IDs, quantities and comparison prices under `mns:api-cart:v1:<API origin>`. The bag reads the current catalogue on entry and before additions or increases. Persisted prices never determine totals. Missing or insufficient lines remain removable and are excluded from the available subtotal. The checkout contract caps distinct packs at 20 and units per pack at 100 independently of available stock. No reservation, shipping quote or checkout request is made.

Use isolated browser fixtures to check refresh, stock reductions, changed prices, removal, storage errors and demo isolation. Repeat with approved live products when available.

## Phase 3.1 read-only catalogue

Set `VITE_COMMERCE_MODE=demo` for the existing local simulation. An unset mode keeps the existing demo default. For read-only browsing, set `VITE_COMMERCE_MODE=api` and `VITE_API_BASE_URL` to the confirmed public HTTP(S) origin without credentials, query, fragment or API path. Restart Vite or rebuild after configuration changes. Never put secrets in Vite variables.

The client appends `/api/products` or `/api/products/:slug`. Confirm the frontend origin is allowed by the backend. Invalid configuration blocks browsing. A failed request never loads the demo store.

Before release, verify list, search, detail, refresh, browser back, gallery, pack changes, empty results, 404, zero stock, missing images, offline retry and disabled API checkout and absence of admin controls. Check demo intro, catalogue, cart and guest checkout separately. Automated fixtures do not establish live API connectivity.

Chrome verification on 2026-12-25 confirmed CORS from http://localhost:5174 to http://localhost:4001, an empty live catalogue, a missing product (404) and recovery after a simulated network failure. Populated browsing used browser fixtures only. **Pending** — repeat list, search, detail, gallery, price and stock checks against approved live products when available.

Run from the repository root with Node 22.17 or newer in the Node 22 line.
Use `npm ci` for a clean install from the root lockfile.

| Command | Scope |
| --- | --- |
| `npm run lint` | ESLint recommended rules and React hook usage in src and the Vite config. Warnings fail CI. |
| `npm run format:check` | Prettier checks frontend TypeScript and tooling files. See exceptions below. |
| `npm test` | Vitest discovers tests only under the root src directory. |
| `npm run typecheck` | Strict TypeScript checks for src, including tests. |
| `npm run build` | TypeScript followed by a production Vite build into dist. |

The frontend workflow runs on pull requests and pushes to feature/hari-frontend-v2.
It needs only repository read access and no database, backend secrets or deployment permissions.

## Boundaries

- Babel parses TypeScript for ESLint because the available typescript-eslint parser excludes TypeScript 7. The compiler checks unresolved and unused names. ESLint 9 is deprecated. Upgrade ESLint and the Babel parser together once the Node baseline supports Babel 8 (22.18+ on Node 22).
- App.tsx has pre-existing formatting differences. Prettier checks syntax-tree stability there without enforcing a full reformat. Prettier covers the cinematic component and its CSS.
- Tests cover INR formatting, invalid display values, stored rupee conversions and demo cart arithmetic. They do not exercise browser storage APIs, React rendering, accessibility, live inventory, shipping, payments or backend contracts. No coverage percentage is asserted.

## Phase 2.5 browser regression

Use an isolated Chrome profile and a loopback Vite server. Never seed an existing user profile. The following checks ran locally against the demo on 2026-12-24. They are separate from Vitest and CI.

- At 360, 390, 768, 1024 and 1440 CSS pixels, check home, collection, detail, cart, checkout, empty bag and admin for document overflow, clipped controls, missing labels and targets under 24 pixels. Monitor console errors, failed requests and images.
- Open all five oils and compare every pack price with the coordination table. Check both gallery images, search and previous/next navigation.
- Add 1L and 2L Sesame Oil. Expect INR 1,260, then INR 1,680 after increasing 1L, then INR 1,260 after decreasing and reloading. Confirm shipping is payable and pending. Remove 1L and expect INR 840. Remove 2L and check the empty bag.
- In a separate fresh profile, seed mns-cart with two 1 litre peanut units, a 500 ml sesame line and a malformed entry. Expect INR 700, two warnings and all original entries retained. Use fictional delivery data for a local simulated order only.
- Change the 2L Sunflower demo price to INR 631.25 and synthetic stock to one. Reload, verify the price and check that a second addition is blocked.
- Check Tab and Enter navigation, heading focus, visible focus rings and Escape dismissal of the nonmodal mini-cart. Verify reduced motion stops automatic gallery changes and normal motion restores them. Compare computed search placeholder and product tag colors against their card surfaces.

The final Chrome runs showed no console errors, missing assets or horizontal overflow in these checks. This was a targeted desktop Chrome viewport and keyboard review. Physical touch devices, screen readers and other browser engines remain unverified.

## Phase 2.6 storefront review

The customer theme in `src/storefront.css` defines the palette, type, spacing, borders, elevation and motion. The dashboard retains the existing theme in `src/style.css`. Home and search share ProductGrid in `src/Storefront.tsx`. The decorative fields illustration uses the original demo bottle images as a separate foreground layer. Catalogue and cart calculations remain in the existing modules.

Repeated the Phase 2.5 Chrome checks at 360, 390, 768, 1024 and 1440 CSS pixels. Also checked the heritage link, empty search recovery, mobile bag panel and admin access from the footer. No document overflow or console errors were observed in the final run. Sampled contrast ratios were 5.96 to 1 for the primary button and 5.55 to 1 for rust text on the paper background. These checks do not establish full accessibility compliance.

Local screenshots are under dist/phase26/before and dist/phase26/after. They are ignored build-directory artifacts and can be replaced by a default build. Compare home, shop and detail PNGs at 390, 768 and 1440 pixels. Use a separate build output directory to keep local captures intact.

## Phase 2.7 intro

Test the production preview in a fresh browser tab at mobile and desktop widths. Measure from playback start. Expect 2.3 seconds of uncropped footage and 0.7 seconds of logo including the fade. Check Skip intro and Escape. Reload in the same tab and navigate through product, cart and checkout without a second video request. Test reduced motion, denied autoplay and a stalled start (500 ms cutoff). The storefront renders independently.

Original untracked source SHA-256 before integration

- CinematicIntro.tsx - 7D3E76F13D67291B5DEDAC3AAA925D1CB51306D4ECD599D757AE1253667B2215
- cinematic-intro.css - 3F9E282B1767ED7E2D46C6D781AA465D3B6859AAFABE0F5A7DDADC47F5404BAB

## Phase 2.8 customer journey

In an isolated Chrome profile on the local production preview, inspect home, search, product details, bag drawer, bag, guest checkout, demo confirmation and history at 360, 390, 768, 1024 and 1440 CSS pixels. Check one h1, no horizontal overflow, controls at least 24 CSS pixels, loaded images and descriptive titles. Verify all 15 prices against the coordination table and both gallery images per oil.

- Try a whitespace-only city and 000000 PIN together. Both should show inline errors and focus should move to the city. Check valid fictional data, no payment or shipment, pack details in history, and no duplicate order on Back or Forward.
- Verify keyboard Enter opens the bag drawer from Add and Escape returns focus. Check the selected pack after Back from the bag. Test zero stock, a one-unit limit, damaged storage and a blocked product image in an isolated profile.
- Screenshots are ignored local files under dist/phase28-*.jpg. The 40-record unit test exercises catalogue indexing only. Physical devices, other engines and real-world performance remain unverified.
- Keep noindex in place. The Open Graph image uses the app base path. Set absolute sharing URLs and verify external previews when a public origin is approved.
