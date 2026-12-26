# Owner business API

All owner paths below are relative to /api/admin. Use the existing owner cookie and origin. POST requests require JSON and X-Admin-CSRF. Pages start at 1, with limit 25 by default and a maximum of 100. No endpoint accepts a provider token, edits reconciliation decisions or submits a payment or refund.

## Audit history

GET /audit accepts page, limit, action, entityType, entityId, adminId and an optional pair of inclusive IST dates (from and to, up to 366 days). Filters use exact matches. Results are newest first and omit metadata and account profiles.

## Ledger

- GET /payments returns ledger entries grouped by order page. GET /payments/:id accepts a local payment ID or gateway payment ID. Use the local paymentId for POST /payments/:id/review with a reason of INVESTIGATING, ESCALATED or CHECKED_RECORDS. This appends an internal audit record only.
- GET /payments/summary takes from and to. Payment state counts follow payment creation, capture amounts follow the recorded gateway payment date, allocations follow allocatedAt and processed refunds follow the first verified local observation.
- GET /notifications accepts a status filter. The full history retains internal states but excludes recipients, provider IDs, request bodies and credentials. POST /notifications/retry accepts orderId (order number), version (display history length) and a unique key. A replay with the same key and version is harmless. Retry eligibility is checked again under the order and payment locks.
- For the frontend reconciliationAdapter use GET /payments?view=adapter and GET /notifications?view=adapter with the same page and limit. Supply the corresponding clear orders to the decoder. The preview union has no state for an attempt without a gateway ID, a refund review or an ambiguous send. Use the full ledgers for those states. Sent in the preview means provider acceptance. Only a signed delivered/read event establishes delivery.

## Reports and exports

GET /reports takes inclusive from and to dates (YYYY-MM-DD, Asia/Kolkata, up to 366 days). Optional interval is Daily, Weekly (Monday), Monthly or Custom. The preview fields describe currently clear paid orders by gateway payment date. captureActivity includes all verified INR captures. allocatedRevenue, allocatedGoods, allocatedShipping and allocatedTax follow allocation dates and retain historical sales after later reversals. Stock and fulfilment show current state.

The gateway payment creation timestamp is the existing capture activity date. It is not a separate settlement timestamp. processedRefundsByCapture follows original captures, including later observed processed refunds. processedRefundsByObservation follows the first local observation of processed status. Historical rows missing that timestamp are not assigned an invented processing date. Neither measure certifies feed completeness. Refund totals requiring a complete feed, net collections and merchandise net of allocated refunds remain null until that evidence exists. No tax decomposition or cost estimates are calculated.

GET /exports/{orders,sales,payments,inventory,movements} takes the same date query. Orders use creation date. Payments use capture date or attempt creation date. Inventory shows current quantities plus movement delta within the interval. Money is integer paise. Reports and downloads reject oversized results (2,000 source orders or variants, 2,000 export data rows). Narrow the interval for oversized activity queries.

## Settings

GET /settings returns revision and data. POST /settings accepts the same envelope. On conflict reload before saving. The homepage field extends the preview preferences. GET /api/settings exposes display name, approved contact and social fields, homepage, SEO and fixed policies. Business registration, address, inventory preference and policy draft stay private. Render content as text.

## Paid-order worker

Use npm run notifications:dev for TypeScript or npm run build followed by npm run notifications:start for the compiled worker. Deployment requires the additive migration and regenerated Prisma client. No worker starts with the API. Disabled delivery still permits a running worker to queue new pending allocations. Existing cleared obligations remain cleared. The worker handles up to 20 obligations and 10 claims per batch. It stops taking new work on SIGINT or SIGTERM.

Delivery is off unless WA_ENABLED is true. Configure these variables only in trusted deployment secrets.

- WA_VERSION is a supported Graph version in vNN.0 format. WA_PHONE_ID is the sender phone number ID. WA_TOKEN is the provider credential.
- WA_OWNER is the authorized owner number in international digits without a plus. WA_VERIFIED_OWNER must independently match the owner verified during onboarding.
- WA_TEMPLATE and WA_LANGUAGE identify the approved template. WA_APPROVED_TEMPLATE must match the approved name and language joined by a colon. These are deployment attestations. No online verification is performed.
- WA_APP_SECRET verifies signed callbacks. WA_VERIFY_TOKEN is the separate webhook challenge token. GET and POST /api/webhooks/whatsapp handle verification and status callbacks respectively. Keep the callback active for outstanding messages.

The approved body must accept nine positional text parameters in order, namely order number, item quantities, merchandise paise, shipping paise, separate tax paise, total paise, shipping selection, customer name and delivery address. Keep the template private to the authorized owner. Never include credentials in CMS data or logs.

A claim can expire safely before sending. An expired sending lease or unclear provider result requires reconciliation. Only definite pre-acceptance rejection can trigger automatic backoff, up to three attempts. Manual retries are capped at ten attempts. A payment hold can be retried after clearance if no provider handoff occurred. No exactly-once external delivery guarantee is assumed.
