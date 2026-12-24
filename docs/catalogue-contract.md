# Phase 2.3 catalogue handoff

## Frontend boundary

Use `Catalogue` in `src/catalogue.ts` to list products or look up a product or variant by ID. Missing IDs return `undefined`. The existing `Product` and `ProductVariant` types in `commerce.ts` describe transport data. The separate domain types add nullable category, publication, capacity, packed weight and availability information. Categories are records with an ID and name, so a new category needs no code change.

Only explicit imports of `src/demoCatalogue.ts` supply the five demo oils and fifteen possible packs. All prices are independent integer paise. IDs and SKUs are synthetic. Stock, availability, publication and packed weight are unknown. Existing optimized images represent the demo only. Never send fixture IDs to checkout.

`loadApiCatalogue` takes an injected reader for decoded product arrays. No HTTP client is connected yet. Empty results stay empty and errors propagate. At ingestion, require unique nonblank IDs, positive safe integer prices and nonnegative safe integer API stock. Known weights and capacities must be positive whole grams and millilitres respectively. Missing weight blocks shipping calculations. Never derive it from capacity.

## Phase 2.4 browser demo

App.tsx uses demoCatalogue explicitly. The collection shows the 1L price and the product selector reads each pack's independent price. Cart lines reference a validated product and globally unique variant ID. Demo inventory starts at 100 synthetic units per variant, matching the checkout quantity ceiling. Demo admin edits affect one variant only. This overlay never supplies production inventory or changes catalogue availability. Only the item subtotal is known. Shipping is payable and both the charge and final total remain unknown. Checkout simulates an online order locally with no payment request. Use fictional details only.

On first read, demoStore.ts imports legacy data in memory. The first successful edit or warning dismissal saves cart, inventory, order snapshots and warnings together under mns-demo-v2. Original mns-cart, mns-products and mns-orders keys remain untouched. Subsequent reads use v2 even for an empty cart.

- Only exact legacy 1 litre packs with known IDs map to 1L, including peanut to Groundnut Oil. Duplicate lines merge within the quantity limit. Unsupported 500 ml, invalid, unknown and over-limit lines stay in the original key with a visible warning. Review the bag before proceeding.
- Old 500 ml prices and shared stock have no independent variant equivalent. They remain in the old key. Imported carts use current demo prices. Historical orders keep original pack labels and totals converted from rupees to paise. New orders snapshot variant IDs, unit prices and merchandise subtotal.
- Unreadable legacy arrays trigger warnings. Damaged v2 data blocks edits. Stale writes or storage failures leave changes unconfirmed. Reload after resolving storage access. Preserve the original keys before any manual recovery. Browser storage is demo-only and provides no authentication or production order authority.

## Implemented in backend source at 46b251b

Reviewed `backend/src/app.ts`, the product, shipping and checkout routes and corresponding services, plus the inventory service. These are source contracts, not live endpoint results.

### Products

Both GET requests take no body. Success is HTTP 200 with `{success:true,data}`.

- `/api/products` returns an array of active products ordered by sortOrder then name.
- `/api/products/:slug` returns one active product. Slugs are 1-160 lowercase ASCII letters or digits in groups separated by single hyphens. Invalid syntax returns 400 and absent or inactive products return 404.
- Product fields are string id, name and slug, nullable string description, numeric sortOrder, images and variants.
- Images ordered by sortOrder contain string id and imageUrl, nullable string altText and numeric sortOrder.
- Active variants ordered by creation time contain string id, sku and packLabel, numeric pricePaise, nullable numeric compareAtPricePaise and numeric stockQuantity. Ignore comparison pricing. Active filters do not guarantee stock. Reservation decrements stock conditionally and expiry release restores it. Treat zero as unavailable and recheck positive stock at checkout.

### Shipping

`GET /api/shipping/check/:pincode` accepts six digits with a nonzero first digit. Invalid input returns 400. HTTP 200 wraps either `{serviceable:false,pincode}` or `{serviceable:true,pincode,city,state,shippingFeePaise}` in the same success envelope. The fee comes from one PIN record. There is no cart, weight or service choice in this request.

### Checkout

`POST /api/checkout` requires a trimmed Idempotency-Key header of 1-128 characters and strict JSON. Reuse the same key only for retries of the same checkout.

| Request field | Constraint |
|---|---|
| customerName | Trimmed, 2-100 characters |
| customerMobile | 10 digits beginning with 6-9 |
| addressLine1 | Trimmed, 5-200 characters |
| addressLine2, landmark | Optional trimmed strings up to 200 and 120 characters respectively |
| pincode | Same as shipping |
| items | 1-20 objects containing only productVariantId (trimmed string, 1-128 characters) and quantity (integer 1-100). Repeated variant quantities sum to at most 100. |

Map cart variantId to productVariantId. Do not submit prices or shipping fees. HTTP 201 creates a reservation and HTTP 200 retrieves an existing checkout. Both return `{success:true,message,data}`. Data includes orderId, orderNumber, status, currency (INR), subtotalPaise, shippingFeePaise, taxPaise, totalPaise, reservationExpiresAt (serialized timestamp) and items. Each item contains productVariantId, productName, variantLabel, sku, unitPricePaise, quantity and lineTotalPaise. Reservation is not proof of payment.

### Error handling

Route failures use `{success:false,message}`. Checkout may include a code or validation errors as an array of `{field,message}`. Handle 400 with field guidance, 404 with a missing product state and 409 by resolving the conflict (changed request under the same key, serviceability, product, stock, reservation or order state). Validate HTTP status, envelope and payload before mapping. Handle timeouts, throttling, malformed responses and 500 errors with safe retry messaging. Never log customer details or substitute demo data.

## Proposed for co-founder review

- Return category {id, name}, explicit publication status, nullable capacityMl and a defined per-variant availability flag. Agree whether shoppers need exact stock counts. Support owner-managed category creation, renaming, assignment and archival without fixed frontend enums.
- Provide authorized product and variant editing, independent SKU, price and inventory changes, archival and image upload, replacement, removal, ordering and alt text. Validate image type and size server-side.
- Maintain nullable packedWeightGrams per variant in owner data. Compute packed parcel weight server-side, including outer packaging. Return eligible service IDs and charges from a cart-aware quote and revalidate selection in checkout. The public product response need not disclose internal weight data.
- Align the minimum price rule. Checkout currently rejects negative unit prices but allows zero at the unit level. The frontend catalogue rejects zero pending agreement.

## Unverified

Confirm live response shapes, category and image workflows, publication semantics, stock visibility, scheduled release, concurrent reservations and retry behavior with the backend lead. Client-approved imagery, prices, sellable packs and weights remain pending. See the [coordination document](MANA-NELA-SIRI-project-coordination.md) for postal and payment dependencies.
