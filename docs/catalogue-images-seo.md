# Catalogue images and search metadata

## Cloudflare preparation

1. Sign in to the Cloudflare account that manages the intended image domain. Open **Storage & databases ? R2 Object Storage ? Overview**. Enable R2 if needed. Select **Create bucket**, enter a unique lowercase name, use automatic location, the default jurisdiction and Standard storage, then select **Create bucket**. Use a dedicated bucket containing only public catalogue images. See [Cloudflare bucket creation](https://developers.cloudflare.com/r2/buckets/create-buckets/).
2. On **R2 Object Storage ? Overview**, copy the Account ID under **Account Details**. Next to **API Tokens**, select **Manage ? Create Account API token**. Name the token, choose **Object Read & Write**, select **Apply to specific buckets only**, and select just the new bucket. Choose expiry and any applicable server egress IP restrictions. Select **Create Account API token**. Save the displayed Access Key ID and Secret Access Key immediately in the backend secret manager. The S3 client uses the key pair. See [R2 API tokens](https://developers.cloudflare.com/r2/api/tokens/).
3. Open the bucket and choose **Settings ? Custom Domains ? Add**. Enter an unused hostname on the same account, for example `images.example.com`. Select **Continue**, review the DNS record and select **Connect Domain**. Wait for **Active** and HTTPS. Leave the public development URL disabled. See [Cloudflare public delivery](https://developers.cloudflare.com/r2/buckets/public-buckets/). Anyone with the URL can read a draft image. Never upload sensitive files. The browser sends writes to the owner API, so bucket write CORS is unnecessary.
4. Allow the hostname in any storefront and admin image CSP. Preserve the domain and bucket for existing URLs. Keep lifecycle expiration off for the products prefix. Cached copies can persist after removal until expiry or purge.

## Backend release prerequisites

Install both Node projects from their lockfiles. From backend install Python 3 with a supported, patched Pillow build including libwebp. Run `python3 -m pip install -r requirements.txt` in the backend runtime environment (Windows uses `python`). Include images.py beside dist, allow isolated Python subprocesses and verify `python3 -I -c "from PIL import features; assert features.check('webp')"`. The backend lint script uses the root ESLint installation.

Set these variables only on the API server. Never use Vite variables for credentials.

| Variable | Value |
| --- | --- |
| IMAGE_STORAGE_PROVIDER | r2 for production, local for development and tests |
| R2_ACCOUNT_ID | Account ID from Overview |
| R2_ACCESS_KEY_ID | Scoped token access key ID |
| R2_SECRET_ACCESS_KEY | Scoped secret access key |
| R2_BUCKET_NAME | Exact dedicated bucket name |
| R2_PUBLIC_BASE_URL | HTTPS custom origin without a path or trailing slash, e.g. https://images.example.com |

Use NODE_ENV=production on the deployed API. Missing configuration and R2 errors fail uploads. Development local mode serves backend/product-uploads. Keep public delivery available for any previously stored URLs. Changing providers does not copy or rewrite files.

Before an authorized release, review pending migrations, back up PostgreSQL, regenerate Prisma Client with `npx prisma generate`, build, and apply reviewed migrations with `npx prisma migrate deploy` before starting the new API. The new migration adds category description and override columns plus an upload ledger. It contains no data updates. Allow image POST bodies up to 5 MiB through the reverse proxy. Keep the API running for hourly cleanup and monitor cleanup errors.

## Acceptance checks

On a staging database and bucket, sign in as owner and add multiple still JPEG, PNG and WebP images. Limits are 12 per product, 5 MiB each, 8192 pixels per side and 24 megapixels. WebP output fits 2560 pixels per side without enlargement. Check previews, reorder, replace, add alt text, save and reload. Confirm HTTPS delivery with image/webp and check the first image on the public product. Share one image with another product and confirm removing it from one preserves the other. Only registered uploads qualify for cleanup. Abandoned uploads and final removals receive a 24-hour grace period. A failed cleanup retries on a later sweep. Legacy optimized assets stay untouched.

Leave each optional search field empty for automatic metadata. The live product detail and selected category use their current names and real descriptions. Short descriptions stay short. A word boundary may put a longer excerpt below 150 characters. Clearing an override resumes generation. Slugs and canonical links are unchanged. Category tabs share the collection URL. React updates metadata after the API response, so crawlers and social previews that skip JavaScript may see the original HTML. Reliable initial metadata needs server rendering or prerendering.

### Integration checkpoint on 30 December 2026

Live acceptance remains pending. Verify the migration and rollback plan on a PostgreSQL staging copy, including concurrent order updates. Test Deepam sign-in and permissions, Kanban moves and customer tracking, category visibility and recovery, and product draft, publish, disable, delete and restore flows. Run the R2 and metadata checks above. Check the green and ivory admin layout on desktop and mobile. Verify the 800 ms logo hold and 500 ms reveal on first visit, reduced motion, internal navigation and absence of cinematic requests.

Rerun the full backend suite in a network-enabled development environment before release. The sandbox blocked normal test startup at Windows user lookup and the fallback run had local HTTP failures.
