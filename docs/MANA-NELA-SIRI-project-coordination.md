# MANA NELA SIRI — Shared Project Coordination

**Repository:** https://github.com/Harshavarma5568/mana-nela-siri  
**Default branch:** `main`  
**Frontend branch:** `feature/hari-frontend`

## 1. Team ownership

### Hari — Frontend lead
Work on `feature/hari-frontend` and frontend-only files:
- Premium homepage and brand presentation.
- Product catalogue and product detail/gallery UI.
- Cart and checkout experience.
- Customer mobile-number/OTP screens.
- Address entry and confirmation UI.
- Shipping charge display from the backend API.
- Payment UI, order confirmation, packing animation and tracking UI.
- Responsive layouts and frontend accessibility.

### Manikanta / backend lead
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
2. Hari must not modify `backend/`, Prisma schema, backend configuration or production settings.
3. Backend work must not overwrite frontend files owned by Hari without coordination.
4. Preserve existing work. Before major edits, create a backup; never delete or overwrite unrelated backups.
5. Do not invent product prices, bottle sizes, product specifications or product photographs. Client-supplied data is authoritative.
6. Do not expose secrets, API keys, OTPs, payment credentials or production environment files in Git.
7. Keep local development isolated. Do not stop, reconfigure or interfere with other projects or servers.
8. Review and test pull requests before merging.

## 3. Product facts and confirmed constraints

- Brand: **MANA NELA SIRI**.
- Product categories planned: sunflower, groundnut/peanut, kusuma/safflower, coconut and sesame oils.
- Initial launch bottle size: **1 litre for all five oil varieties**. Additional sizes may be added later.
- Actual product photographs and prices must come from the client; physical bottle and packaging weights must be confirmed before shipping calculations are finalized.
- Default dispatch post office: **Autonagar Post Office, Hyderabad, Telangana 500070**.
- Confirmed post-office location is not a confirmed warehouse/pickup street address.
- Doorstep pickup is not required by default.
- Shipping must be calculated by the backend using verified applicable India Post service/tariff rules, packed weight (including packaging), and destination PIN. Do not hardcode guessed shipping prices in the frontend.
- The frontend displays the backend-calculated shipping result; it must not independently calculate or invent the tariff.

## 4. Frontend ↔ backend integration contract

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
- Packed parcel weight, including packaging (authoritative calculation must be defined by backend).
- Dispatch origin PIN: `500070`.

### Shipping response expected by frontend
Backend should return the available service option(s), charge in INR, estimated delivery information only when supported by carrier data, and any restrictions/errors. The frontend must present returned values without fabricating them.

**This is not a finalized API schema.** Record the exact agreed endpoint and JSON examples here when both leads approve them.

## 5. Git workflow

### Hari
```powershell
git switch feature/hari-frontend
git pull origin feature/hari-frontend
# make frontend changes and test
git add <specific-frontend-files>
git commit -m "Build <frontend feature>"
git push origin feature/hari-frontend
```
Then open a pull request from `feature/hari-frontend` into `main`. Do not stage backup files or unrelated changes.

### Backend lead
Use a separate branch, for example `feature/backend-shipping`. Commit only intended backend changes and open a pull request into `main`.

### Integration
- Keep PRs focused and describe changed files, tests and known limitations.
- Review the diff before merging.
- If both branches need the latest `main`, coordinate first and merge/rebase deliberately; do not force-push shared work.
- After merge, each developer fetches and updates their own branch.

## 6. Shared status board

Update this section whenever work changes. Use ISO dates (YYYY-MM-DD).

| Area | Owner | Status | Notes / PR |
|---|---|---|---|
| Frontend homepage and brand UI | Hari | Not started / update | |
| Product catalogue and detail UI | Hari | Not started / update | Client data pending |
| Cart and checkout UI | Hari | Not started / update | |
| Login / OTP UI | Hari | Not started / update | Backend contract needed |
| Address and shipping UI | Hari | Not started / update | Backend tariff API needed |
| Payment and order confirmation UI | Hari | Not started / update | Backend contract needed |
| Packing animation and tracking UI | Hari | Not started / update | |
| Product / inventory APIs | Backend lead | In progress / update | |
| Checkout / orders / payments | Backend lead | In progress / update | |
| India Post shipping engine | Backend lead | Pending / update | Verify official tariff and service rules |
| Integration and end-to-end tests | Both | Pending / update | |

## 7. Decision and handoff log

Add new entries at the top. Include date, decision, owner and affected files/API.

| Date | Decision / update | Owner | References |
|---|---|---|---|
| 2026-12-23 | Initial launch confirmed: 1-litre bottles across all five oil varieties. | Team | Product catalogue / shipping |
| 2026-12-23 | Initial shared coordination document created. | Team | `docs/project-coordination.md` |

## 8. How to use this document across ChatGPT tabs

Each ChatGPT conversation is separate and does not automatically share live context with the other. Both leads should:
1. Read this document at the start of a work session.
2. Update the status board and decision log through a reviewed Git commit / pull request.
3. Share the relevant commit or PR link in the other ChatGPT tab when a handoff is needed.
4. Treat the repository and merged decisions as the shared source of truth.

**Last updated:** 2026-12-23
