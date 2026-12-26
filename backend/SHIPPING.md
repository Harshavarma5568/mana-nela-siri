# Guest shipping

POST /api/shipping/quote takes pincode and items. POST /api/checkout/review
takes the guest checkout body with shippingQuoteId and shippingServiceId
(standard or express) and makes no reservation. POST /api/checkout takes
the same body and Idempotency-Key. An exact retry returns the existing
active hold without extending it, even if the original quote has since expired.
A new order requires an unused, current quote. Refresh quotes after price changes.

## Activation

Leave SHIPPING_POLICY_JSON unset until verified. It is a strict JSON object.
See shipping-policy.ts for the recorded paise table and shipping.test.ts
for synthetic configuration. Never use the fixture for fulfillment.

- verifiedTable must be contract-reference-v1 only after confirming the exact
  reference rates for dispatch from Autonagar, Hyderabad 500070.
- version identifies the approved tariff. ttlSeconds is a positive integer.
- gst must be finalPricesNoAddedTax. Enable only when product prices and
  shipping fees are final and checkout adds no separate tax.
- destinations maps exact serviceable PIN strings to objects with zone
  (local, withinState, zoneMetro or otherStates) and optional standard and
  express objects. Omit unavailable services. ShippingPincode must also
  mark the PIN serviceable. Its legacy fee is ignored.
- Each service needs maxGrams and eligibility set to packedUnitsActualWeightOnly.
  This certifies that the sum of verified unitShippingWeightGrams includes
  all packing, all offered combinations within the limit qualify, and
  volumetric weight does not apply (stored as zero). Leave disabled if
  dimensions, additional packing or other eligibility checks are required.
- Omit additionalKg to disable weights above 5000 g. exactOnly permits whole
  additional kilograms. ceil charges each started additional kilogram.
  Configure only the verified rule.

Unsupported policies require implementation before activation. Restart all
instances together on configuration changes. No database migration is needed.
