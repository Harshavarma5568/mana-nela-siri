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

## 3. Product facts and confirmed constraints

- Brand: **MANA NELA SIRI**.
- Confirmed oils include Sunflower, Groundnut, Kusuma, Coconut and Sesame.
- Supported capacities are 1L, 2L and 5L. Remove unsupported 500ml options and labels from customer and admin UI. Never infer which oil and capacity combinations are available.
- Actual product photographs and prices must come from the client; physical bottle and packaging weights must be confirmed before shipping calculations are finalized.
- Default dispatch post office: **Autonagar Post Office, Hyderabad, Telangana 500070**.
- Confirmed post-office location is not a confirmed warehouse/pickup street address.
- Dispatch at the post office counter. No doorstep pickup by default.
- The backend grants free shipping for a merchandise subtotal of ₹1,000 or more. Below ₹1,000, the backend calculates applicable India Post charges using verified applicable India Post service/tariff rules, actual packed parcel weight (including packaging), and destination PIN. Do not hardcode guessed shipping prices in the frontend.
- The frontend displays the backend-calculated shipping result; it must not independently calculate or invent the tariff.

### Pending confirmation

- Whether to offer cash on delivery (COD). Its presence in the demo does not establish support.
- How guests retrieve orders and verify access.
- Availability matrix by oil and capacity, verified prices, approved photographs and actual packed weights. Never invent missing values.
- Hosting provider and deployment environment.

## 4. Frontend and backend integration contract

- Allow guest checkout without OTP. The backend validates merchandise subtotal and inventory and reserves stock for five minutes. Release the reservation if still unpaid at expiry.
- Use Razorpay for online payments. The backend verifies payments and confirms inventory and orders. Show paid or confirmed states only after backend confirmation. Browser storage and payment callbacks alone cannot establish these states.

Before connecting a screen to an endpoint, both leads must agree on:
- Endpoint path and HTTP method.
- Request and response JSON shape.
- Authentication/session requirements.
- Validation and error response format.
- Loading, empty and failure states.
- Whether the endpoint is implemented and tested.

### Shipping input expected by the backend
- Customer-confirmed delivery address and destination PIN.
- Cart contents / product identifiers and quantities.
- For subtotals below ₹1,000, the backend obtains actual packed weight including packaging. If unavailable, report the missing input instead of guessing a charge.
- Dispatch origin PIN: `500070`.

### Shipping response expected by frontend
Backend should return the available service option(s), charge in INR, estimated delivery information only when supported by carrier data, and any restrictions/errors. The frontend must present returned values without fabricating them.

**This is not a finalized API schema.** Record the exact agreed endpoint and JSON examples here when both leads approve them.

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

The current demonstration stores products, cart and orders in browser storage and simulates online payment. API integration pending describes frontend connectivity. Backend implementation status is unverified. Testing pending means production behavior has yet to be verified.

| Area | Owner | Current implementation | API integration | Testing |
|---|---|---|---|---|
| Homepage and brand | Manikanta | Presentation UI exists | No API identified | Mobile, animation and accessibility checks pending |
| Catalogue, details and cart | Manikanta | Demo data and local cart, 500ml cleanup pending | Product and stock APIs pending | Variant and cart tests pending |
| Guest checkout, address and shipping | Both | Demo form | Shipping and reservation APIs pending | ₹999 and ₹1,000 boundary, PIN, weight and five-minute expiry tests pending |
| Payments and orders | Both | Simulated payment and local order history | Razorpay verification and order APIs pending | Payment success, failure and order reconciliation tests pending |
| Admin products and inventory | Both | Local demo edits | Backend access control and inventory APIs pending | Desktop, authorization and stock tests pending |
| Packing animation and tracking | Manikanta | Implementation unverified | Tracking contract pending | Testing pending |

**Production readiness remains unverified.** End-to-end testing is pending for both leads. Confirm live data, backend integration and test results before marking any flow production-ready.

## 7. Decision and handoff log

Add new entries at the top. Include date, decision, owner and affected files/API.

| Date | Decision / update | Owner | References |
|---|---|---|---|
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
