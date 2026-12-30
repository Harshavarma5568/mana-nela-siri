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
  express objects. Omit unavailable services. Without a parcel import, ShippingPincode must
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

## Directory and national policy files

Use a complete, reviewed [Department of Posts directory](https://data.gov.in/catalog/all-india-pincode-directory-through-webservice). Supply POSTAL_DIRECTORY_FILE as a private local UTF-8 JSON array of records with pincode, officename, district and statename. Flatten all pages of the export first. Verify source, release date, completeness across the 28 states and 8 union territories, duplicates and state names before activation. Set POSTAL_DIRECTORY_SHA256 to the lowercase SHA-256 of the approved file. The checksum pins the reviewed bytes. It cannot establish their provenance or coverage.

The lookup lists all matching offices. A district or office name cannot replace the verified delivery city. ShippingPincode supplies checkout city, state and serviceability unless the approved policy includes a parcel record. A configured directory missing the PIN blocks the quote. Without a directory the existing serviceable PIN configuration continues to operate.

For large contracts set SHIPPING_POLICY_FILE to a reviewed JSON file in the same schema as SHIPPING_POLICY_JSON. Supply only one. Map each verified destination to the contracted zone and eligible services for Autonagar Post Office, Hyderabad 500070. Never derive a zone from a prefix, office name or state alone. No directory entry activates a rate. Reload the API after approved file changes. Existing slabs, additional-weight rules and quote bindings still apply.

## Phase 5 integration

Use the [catalogue, policy and acceptance workflow](../docs/phase5-completion.md). The optional freeServices array accepts standard and express. An empty list disables the waiver. Omitting the list currently selects Standard only. Confirm commercial scope before launch. The merchandise threshold is strictly above 100000 paise. Always obtain an eligible positive tariff before offering a waiver. The optional booking charge records the actual counter payment independently.

For a reviewed nationwide SHIPPING_POLICY_FILE, each destination can include a parcel object with city, state and boolean serviceable in addition to zone and approved service rules. This takes precedence over ShippingPincode and requires an indexed office in the same state. Leave unapproved PINs out of the policy. Do not mix the synthetic integration policy and a commercial import. Reload approved files through an authorized service restart.
