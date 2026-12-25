# MANA NELA SIRI API handoff

Phase 3.0.2 · 2026-12-25 · Manikanta and backend co-founder

**All proposed contracts, route names, fields and acceptance criteria are pending co-founder approval.** Both leads must approve each contract before connecting its screen. No production activation is authorized.

This handoff reuses the Phase 3.0.1 source audit of frontend `7e3c62e` and backend `4b17652`. Runtime behavior remains unverified. Local weight, quote, shipment and tracking schema changes are uncommitted. They establish no HTTP contract. See the [coordination document](MANA-NELA-SIRI-project-coordination.md) for ownership and business rules.

## Verified public catalogue

Both reads are unauthenticated and take no body. The mounted product router and product service return JSON.

| Request | Success | Other outcomes |
| --- | --- | --- |
| `GET /api/products` | 200 `{success:true,data:Product[]}` | Empty list is valid. No pagination or category filter. |
| `GET /api/products/:slug` | 200 `{success:true,data:Product}` | 400 invalid slug, 404 unknown or inactive product |

Slugs are 1–160 characters matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`. Product errors use `{success:false,message:string}`. Unexpected server errors return 500. Handle rate limits and transport failures separately.

```ts
type Product = {
  id: string
  name: string
  slug: string
  description: string | null
  sortOrder: number
  images: {
    id: string
    imageUrl: string
    altText: string | null
    sortOrder: number
  }[]
  variants: {
    id: string
    sku: string
    packLabel: string
    pricePaise: number
    compareAtPricePaise: number | null
    stockQuantity: number
  }[]
}
```

Only active products and active variants are selected. Products sort by sort order then name, images by sort order and variants by creation time, all ascending. Both arrays may be empty. Zero-stock variants can appear. Prices are independent integer INR paise. Category, publication state, structured capacity, packed weight and explicit availability are absent.

## Read-only catalogue integration gate

- **Co-founder** confirms the target backend revision, reachable API origin, allowed frontend origins, stable IDs and slugs, stock visibility, image hosting and approved catalogue records. Confirm whether the public response may expose exact stock.
- **Both leads** approve sanitized list, detail and error examples from the target environment. Verify empty results, inactive slugs, zero stock, missing imagery, no active variants, malformed responses and outages. Record sign-off in the coordination log.
- **Frontend** separates API origin from the Vite asset base, validates the envelope and nested fields, and passes decoded products to `loadApiCatalogue`. Reuse `formatINR`. Preserve unknown fields as unknown. Never infer capacity, weight or fulfilment from labels or stock.
- **Acceptance** requires safe loading, empty, unavailable, retry and 404 states. Preserve the approved storefront and Basava intro. Isolate demo storage and synthetic inventory. Never fall back to demo prices on API failure or submit API products through simulated checkout.

The existing two reads can support this scope once approved. Categories, shipping, payments and owner writes are separate milestones.

## Proposed API backlog — pending co-founder approval

All paths below start at `/api`. Each row gives the minimum proposed fields. Amounts use integer INR paise, timestamps use ISO 8601 with timezone, and cart lines contain `productVariantId` and integer `quantity`. Agree exact JSON examples, nullability, authorization, status codes and safe field errors before implementation. Keep personal data and credentials out of logs.

### P0 — required before accepting production payments

| Proposed operation | Request and access | Required response | Acceptance criteria |
| --- | --- | --- | --- |
| POST `/shipping/quotes` | Guest, pincode and items | Destination, serverTime, options with quoteId, serviceId, serviceName, available, shippingFeePaise, unavailableReason, expiresAt | Evaluate contractual Standard and Express from Autonagar 500070 using verified zone and packed weight including packaging. Block missing inputs. Only show supported estimates. |
| POST `/checkout` extension | Guest, existing fields below plus shippingQuoteId and shippingServiceId | Existing snapshot below plus selected service, serverTime and agreed guest access mechanism | Bind quote to cart and PIN, revalidate price, stock, service, expiry and positive fee. Require reconfirmation on changes. Include selection in retry comparison. |
| POST `/payments/razorpay/order` | Authorized guest orderId and retry key | gatewayOrderId, amountPaise, currency, public checkout configuration, expiresAt | Initiate only for a valid unpaid reservation. Repeated attempts must not duplicate payment obligations. Agree QR and link eligibility and expiry. |
| POST `/payments/razorpay/verify` | Guest order proof, orderId, gatewayOrderId, gatewayPaymentId, gatewaySignature | orderNumber, paymentStatus, orderStatus, reconciliationStatus | Server verifies identity, signature, amount, currency and capture. Duplicate or delayed events cannot fulfil twice. Browser callbacks never establish payment. |
| GET `/orders/:orderNumber` | Guest access proof, no customer OTP | Authorized order snapshot, paymentStatus, orderStatus, reservationExpiresAt, serverTime | Support refresh and pending-payment recovery. Order number alone grants no access. Return only necessary information. |

**Existing checkout baseline.** Strict `POST /api/checkout` requires `Idempotency-Key` (1–128 characters), customerName (2–100), customerMobile (10 digits starting 6–9), addressLine1 (5–200), optional addressLine2 (up to 200), optional landmark (up to 120), pincode (six digits, first nonzero) and 1–20 items. Variant IDs are 1–128 characters. Quantity is 1–100 including aggregation per variant. Extra fields currently fail validation.

Success returns `{success,message,data}`. Data includes orderId, orderNumber, status, currency, subtotalPaise, shippingFeePaise, taxPaise, totalPaise, reservationExpiresAt and items with productVariantId, productName, variantLabel, sku, unitPricePaise, quantity and lineTotalPaise. Expect 201 for creation, 200 for matching pending replay, 400 for invalid input and 409 for conflicts. Handle optional code and field errors.

**Operational acceptance.** Demonstrate five-minute holds, scheduled release and stock restoration, concurrent checkout, interrupted retries and late captures in Test Mode. Verify the signed `POST /api/webhooks/razorpay` receiver and separate worker through reconciliation. The browser must never call the webhook. Internal payment services have no mounted customer routes.

### P1 — required for owner operations and fulfilment

| Proposed operation | Request and access | Required response and acceptance |
| --- | --- | --- |
| GET `/categories`, extend product reads | Public | Published category id, name and slug, product category association and agreed capacity/unit. Hide drafts. |
| POST `/admin/auth/login`, GET `/admin/auth/session`, POST `/admin/auth/logout` | Owner credentials at login, session thereafter | Owner identity, role, expiry and logout result. Enforce one owner, expiry and revocation server-side on every admin route. |
| GET/POST `/admin/products`, PATCH `/admin/products/:id` | Owner, name, slug, description, categoryId, sortOrder, publication state | Product ID, saved fields and lifecycle state. Validate publication, support unpublish and preserve historical order snapshots. |
| POST/PATCH admin categories, product images and variants | Owner, parent and record IDs, category name/slug, image file or reference, altText, sortOrder, or variant SKU, packLabel, pricePaise, weight and active flag | Persisted records with stable IDs. Validate images and independent variant pricing. Restrict weight edits to owner. |
| GET `/admin/inventory`, POST `/admin/inventory/adjustments` | Owner, variant ID, adjustment delta, reason and retry key for writes | Physical, available and reserved quantities, movement ID for writes. Audit changes and prevent overselling or duplicate adjustments. |
| GET `/admin/orders`, PATCH `/admin/orders/:id/status`, POST `/admin/orders/:id/shipment` | Owner, status filter or order ID, transition, service and consignment number as applicable | Order summaries, saved status and dispatch timestamp. Only verified paid orders enter fulfilment. Reject invalid transitions. |
| GET `/orders/:orderNumber/tracking` | Guest order proof | Status, updatedAt, consignment number and official tracking URL when available. Never invent tracking events. |
| GET `/admin/notifications`, POST `/admin/notifications/:id/retry` | Owner, order filter or notification ID | Delivery status, attempts and lastAttemptAt. Trigger official owner WhatsApp delivery internally after verified payment. Include agreed customer, delivery, line and total details. Deduplicate retries and preserve paid orders on failure. |

### P2 — reporting and operational review

Proposed owner-only GET `/admin/reports` and `/admin/reports/export` accept date range and order status. Return delivered counts, sales totals in paise and matching CSV rows. Reconcile totals against authorized order records. Agree settlement and audit views separately.

## Decisions required from both leads

| Current behavior | Agreement needed |
| --- | --- |
| PIN check returns one stored fee and checkout allows zero. Local service names reference retail. | Confirm contractual tariffs, zone source, packing rules, rounding and service IDs. Charge shipping on every order. PIN lookup alone cannot authorize a quote. |
| Frontend requires city or village. Checkout rejects city and resolves city/state from PIN. | Preserve entered locality separately from postal classification. Agree field mapping and length limits. |
| Checkout permits zero-priced lines. Catalogue adapter requires positive prices. Compare-at prices exist. | Agree positive production prices. Exclude discounts, coupons and promotional comparisons. |
| Reservation decrements stock. Demo validation caps inventory at 100. | Confirm remaining sellable quantity. Never subtract holds twice. Separate physical inventory from per-order limits. |
| Active flags hide products. Admin schema allows multiple roles. | Define draft, published and unpublished transitions. Restrict launch access to one owner. |
| Payment options and guest proof are unresolved. | Require Razorpay online prepayment only, exclude COD and EMI, decide BNPL separately and agree account-free order access. Keep refunds internal with no customer return or refund portal. |

**Approval record** — pending Manikanta and co-founder review. Record the accepted revision, date, agreed examples and unresolved exceptions for each milestone before integration.
