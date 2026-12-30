# Phase 5 integration report

Branch integration/mns-full-stack remains uncommitted. Existing work was hash-checked in _backups/phase5-20261226211621. No migration, service change, external payment, commit or deployment was performed.

## Implementation and decisions

- Pending migration 20261226060000_oil_catalogue sets 1L Peanut ₹550, Sunflower and Kusuma ₹675 each and independent White and Black Sesame ₹850 each. Groundnut keeps its slug and SKU. Generic sesame becomes unpublished. Coconut and historical orders receive no writes. Confirm slugs and 1000 ml capacities before applying. Ambiguous matches abort. Larger packs of the three repriced oils retain prices and stock but are disabled pending approval. Sesame starts with inactive 1L drafts. Add approved 2L and 5L variants through owner inventory.
- Tin copy and photo disclaimers are in place. Replace bottle photos with approved images. Verify all measured weights including tin and protection. Supply descriptions, measurements, prices and stock before publication.
- Server quote and review use authoritative paise totals. ₹1,000.01 qualifies. Standard only is the provisional default. Confirm eligible services before launch. Cart progress is an estimate. Payment uses the order total. Recorded counter charges stay separate in owner reports and CSV.
- The checksum-pinned local index supports shared PINs and office suggestions. No official snapshot was imported. The managed four-PIN policy is for testing only. Confirm parcel and oil eligibility, zones, weight limits and additional kilograms separately. See [shipping configuration](../backend/SHIPPING.md).
- New Order, Packed, Dispatched and Delivered map to the six backend stages. Paired events use the same transaction, locks and audit checks. Packing accepts optional actual measurements, dispatch needs only an India Post consignment number, and completion requires owner confirmation. Test concurrent changes and rollback on PostgreSQL.
- My Orders uses four stages, private access, totals, eligible product images and India Post tracking. Missing or inactive product images may be absent. No verified carrier feed is connected. Existing Razorpay and reservations remain. Paid order alerts now appear in the authenticated admin panel.

## Validation

Frontend typecheck, lint, production build and 315 tests passed. Backend TypeScript compiled. Native tsx failed during Windows user lookup. Ordinary loopback fixture requests failed. All 194 compiled fixtures passed using a temporary in-memory HTTP adapter with the same Express handlers. Prisma schema validation, script syntax and Git whitespace checks passed. In the earlier run, PowerShell policy blocked managed preflight. Direct Node configuration checks passed but PostgreSQL identity verification failed. Migration, live HTTP, mobile layouts, browser errors, failed requests, nationwide coverage and paid lifecycle remain unverified in this batch.

## Files changed

- Backend services shipping-policy.ts and shipping.service.ts, owner orders.ts, settings.ts and finance.ts, shipping.test.ts and orders.test.ts, and the catalogue migration.
- Frontend ApiStore, Storefront, DeliveryOptions, GuestCheckout, LiveReceipt, MyOrders, checkout, guestOrder, orderHistory, shipping, checkout and shipping tests. Admin Business, BusinessRecords, InventoryEditor, Settings and orders.
- scripts/acceptance.ps1, integration.mjs, browser-acceptance.mjs and import-postal.ps1. Shipping, coordination and completion documentation.

## Sesame visibility after migration

The migration intentionally left both sesame records in Draft with inactive 1L variants, no photos, zero stock and no measurements. The public API requires publication and an active product in a visible category. The storefront fetches without caching and renders the returned product list. The earlier first-product check missed the two drafts.

On the running isolated integration host, run **.\scripts\acceptance.ps1 -RepairSesame** with the dedicated owner login. This mode skips migrations, service startup and payments. It compares the database with authenticated owner details and uses revision-checked owner edits to publish only the matching migration drafts. The existing logo stands in for photography. Each fixture gets two test units and the integration 1L parcel values of 1100 g and 90 × 90 × 280 mm. These are synthetic test inputs only. Replace them with approved images, copy, inventory and measured packed values before commercial use. No larger pack is created.

The repair compares all other products and variants before and after, checks all six public list and detail records, and verifies the home and shop grids, both sesame detail pages and separate admin controls in Edge. Rerunning does not replenish published inventory. Local fixture tests passed. Live results require the host run because the restricted session denied loopback and Docker access.

### Sesame demo bottles

Use the image-only mode on the running integration host after both reviewed originals are available in one folder. It requires exact stems mana-nela-siri-SesameOil (MNS-BSES-1L) and mana-nela-siri-WhiteSesameOil (MNS-WSES-1L) with PNG, JPEG or WebP extensions. Check the artwork before running. The older public/brand SesameOil PNG is a generic gingelly label. No WhiteSesameOil source was present in this checkout.

~~~powershell
.\scripts\acceptance.ps1 -SesameImages (Read-Host 'Folder containing both reviewed bottle images')
~~~

The image-only mode uses authenticated owner product edits, preserving image IDs and other gallery entries. It checks the original variants and publication status, the other products, public and owner image URLs, both product grids, details, an isolated shopping bag and the admin thumbnails. The 900 × 1350 WebP demo assets require client-approved tin photos before commercial use. No stock or publication action is part of this mode.

## Paid order notifications

The owner bell replaces WhatsApp. The live application no longer mounts the Meta webhook or exposes an active retry operation. Legacy records remain available. No Meta credentials are needed. The integration launcher keeps external messaging disabled.

The two new migrations add the ADMIN channel, a per-owner NoticeRead table, a verified allocation view and a deferred trigger. The existing unique order allocation and unique NotificationLog allocation reference enforce one notification per verified paid order. The trigger runs at commit, after reconciliation and stock allocation. Backfill reuses previous notices and creates missing entries for eligible historical allocations. Existing history starts unread for each owner. Held or subsequently refunded orders still have a payment history. Only the fulfilment queue determines current eligibility.

Authenticated server-sent events carry change signals only. Owner-authorized requests retrieve history and order details. Read changes require CSRF validation. Passive connections do not extend idle sessions. API commits signal immediately. A shared two-second check covers webhook worker commits while streams are connected. Browser polling runs every ten seconds during disconnection. Sound is opt-in for the current session. No customer details or credentials are saved by the bell.

Changed code includes the Prisma schema and migrations, notification queue and inbox events, payment allocation, admin authentication and inbox routes, owner panel, acceptance scripts and tests. The pre-notification checkpoint is _backups/alerts-20261226213407. No live service, database, payment or Git publication action was taken.

## Consolidated PowerShell workflow

Run from an authorized Windows PowerShell session with Node, Edge, Docker Desktop or native PostgreSQL tools, installed project dependencies and the existing protected environment files. Keep PostgreSQL running. Use an exclusive integration maintenance window. Prepare the dedicated published test SKU with at least two units, the existing verified paid integration order number and owner login. Confirm product slugs, pack capacities and the effect of deactivating unapproved larger packs before proceeding.

~~~powershell
Set-Location 'C:\Projects\mana-nela-siri-integration'
.\scripts\acceptance.ps1 -FinalAcceptance
~~~

1. Preflight verifies the branch, loopback database identity, environment, migration checksums and dedicated process command lines. It permits only pending guest history, oil catalogue, admin channel and paid inbox migrations. Type FINAL at the interactive prompt only when authorized. This stops only the matched integration Vite, inventory worker and API. It leaves PostgreSQL and unrelated services alone.
2. The managed workflow creates a sensitive private PostgreSQL archive under ignored _backups/database-*. It checks the archive inventory, fully decodes it to a null sink and verifies SHA-256. This is archive validation, not a trial database restore. Restrict access and keep the backup outside Git.
3. Prisma applies pending approved migrations, including the transactional catalogue update. The workflow compares Coconut product, image and variant data including inventory and historical order and line snapshots before and after. It regenerates Prisma Client, checks stock, active reservations, migration state and notification uniqueness, then starts missing dedicated services.
4. HTTP and Edge acceptance use the existing managed scripts. Supply the SKU and order number, then use the masked owner prompt. The browser checks authenticated event delivery with a read-state change, restores the original read flag, exercises fallback polling, sound controls, order details, logout protection, responsive layouts, checkout reviews and network errors. The existing payment is never replayed. A real new-payment push remains unverified until an authorized payment occurs.
5. The existing paid order must have a clear allocation. Verification checks amounts, capture, stock consumption, shipment measurements, consignment, stage sequence and corresponding audit entries through the recorded stage. It never advances a historical order. Stages beyond the recorded one remain open. No payment or carrier scan is simulated.

On failure, inspect the last completed step before resuming. A failed backup or migration may leave the dedicated services stopped. Never reset the database or rerun a failed migration blindly. Once migrations and services are verified, the existing -Accept switch reruns acceptance without maintenance.

The optional nationwide postal import is independent. Obtain the full UTF-8 release from the [Department of Posts catalogue](https://data.gov.in/catalog/all-india-pincode-directory-through-webservice). Run scripts/import-postal.ps1 with -Csv and -Version. Verify the manifest, all states and territories and representative shared, rural and island PINs before approving POSTAL_DIRECTORY_FILE and POSTAL_DIRECTORY_SHA256 in the ignored integration environment. Keep the synthetic four-PIN tariff isolated.
