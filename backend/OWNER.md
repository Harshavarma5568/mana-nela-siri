# Owner access

## Deployment prerequisites

The additive migration is staged in
`prisma/20261226000000_owner_sessions/migration.sql` because the development
sandbox denied writes under `prisma/migrations`. Before deployment, place
that folder under `prisma/migrations/` in a writable checkout. Verify that
the initial migration remains untouched. Review and apply the new migration
through the normal release process, then regenerate Prisma Client and build.
The migration adds a session table, expiry and owner indexes, a foreign key
and a security-change trigger. Schema push alone would omit that trigger.

Set NODE_ENV=production, DATABASE_URL and DATABASE_URL_UNPOOLED using protected
configuration. Set ADMIN_ORIGIN to exactly one canonical HTTPS UI origin,
including any nonstandard port and excluding paths, trailing slash and wildcard.
Only loopback HTTP is allowed in development. An absent or invalid admin policy
disables the admin router with 503. Customer routes use separate CORS settings.

ADMIN_IDLE_MINUTES defaults to 30 and ADMIN_ABSOLUTE_MINUTES to 480.
Use positive whole minutes with idle <= absolute <= 10080. Restart instances
together after changes. Existing sessions retain their original absolute limit.
Keep server and database clocks synchronized. Browser cookies are HttpOnly,
SameSite=Strict, host-only and expire at the absolute deadline. HTTPS uses a
Secure __Host- cookie with Path=/, so redact Cookie and Set-Cookie across the
entire API host. Serve UI and API over HTTPS on the same site. Disable shared
caching and redact request bodies and CSRF headers in logs, traces and proxies.

## Initial provisioning

From backend on an authorized operator terminal with the intended database
configuration, run `npm run owner:provision` with no arguments. The command
requires an interactive terminal and hides all input. Enter name, email, a
unique password twice, then type CREATE. Use a password manager. Passwords
must have at least 15 Unicode characters and at most 256 UTF-16 code units.
The command refuses a second owner, including a disabled owner, and never
promotes or resets an existing account. No HTTP registration exists.
Use a separately authorized database recovery process for lost access.
Never put passwords in command arguments or environment variables.

## Transport

Use credentials: include and JSON. The provisional frontend decoder reads
top-level status, role, ownerId and expiresAt (epoch milliseconds). Keep the
extra csrfToken in memory. Do not use preview identities for authorization.

- POST /api/admin/login with email and password and X-Admin-CSRF set to
  the literal login. This non-simple header and exact Origin check protect
  against login CSRF. Success rotates the presented session.
- GET /api/admin/session refreshes idle time up to the absolute deadline
  and returns the session and csrfToken. Send Origin. For browsers omitting
  it on same-origin GET, preserve same-origin fetch metadata and Referer.
- POST /api/admin/logout with an empty JSON object and X-Admin-CSRF set to
  csrfToken. This revokes the current session.
- POST /api/admin/password with currentPassword and newPassword and the
  session CSRF header. Success revokes all sessions and requires login.

A 401 indicates unauthorized or expired access. A 403 indicates denied access.
Limit background polling because authenticated reads count as activity.
Mount future owner handlers after requireOwner and before the fallback in
src/owner/routes.ts. Never use GET or HEAD for business mutations. Recheck
authorization under lock for sensitive transactions.

## Operations

Session credentials are random 32-byte values. Only SHA-256 digests persist.
Changing password hash, role or activation revokes all sessions in PostgreSQL.
Expired records are also removed on login. Monitor OWNER_ audit events.
Login and password changes each allow five requests per IP per 15 minutes.
Admin traffic is limited to 90 requests per IP per minute per process.
Use shared edge limits for multiple replicas and configure trust only for
known proxy hops. Benchmark Argon2id (64 MiB, three passes, one lane) under
expected concurrency. See [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
and [CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

## Category recovery

The authenticated catalogue snapshot separates archivedCategories from categories. Hidden categories stay in categories with visible set to false. Both names (trimmed and case-insensitive) and URL slugs remain reserved after archival.

In Categories, choose Enable for a disabled entry or Restore and enable under Deleted categories. Adding a matching name also offers recovery. The restoreCategory command uses the existing ID and catalogue revision, preserves the slug and product links, and writes an audit entry. Archived entries return at the end of the list. Reload after a revision conflict before retrying.

## Product visibility and recovery

Add product saves a draft. Add images and variants, adjust stock, then publish. Disable and Enable retain the product ID and stock. Delete preserves order references and removes the product from the current list. Select Deleted in the status filter and choose Restore draft to review it before publishing again.

Disabling a category hides its navigation and products while preserving publication settings. Move or delete every current product before deleting a category. If both were deleted, restore the category first. The API retains the existing Unpublished and Archived storage values for disabled and deleted products.

See [catalogue image setup and automatic SEO](../docs/catalogue-images-seo.md) for storage configuration, optional overrides and release checks.
