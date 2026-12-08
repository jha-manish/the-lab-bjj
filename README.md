# The Lab BJJ

Next.js site for The Jiu-Jitsu Lab Waterloo.

## Getting Started

Run the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.


## Square Catalog Data

Catalog data is fetched through `lib/square.ts` using Square's `SearchCatalogItems` endpoint. The site fetches:

- Item-library entries where `website_display` is enabled.
- Appointment services by `product_types: ['APPOINTMENTS_SERVICE']`, because booking services do not need website custom attributes.

The fetched catalog is shared by memberships, shop, free-trial booking, and `/api/square/catalog`.

### Custom Attributes

These Square custom attributes control which item-library entries appear on the website:

- `website_display` controls whether an item-library entry is shown on the site.
- `website_merch` controls whether a displayed item-library entry appears under `Shop > Merch`.

Memberships are displayed when `website_display` is enabled and `website_merch` is not enabled. Merch is displayed only when both `website_display` and `website_merch` are enabled.

### Membership Items

Memberships appear on `/memberships` and under `Shop > Memberships`.

The item's first variation is used for the displayed price and selected purchasable option.

### Merch Items

Merch appears under `Shop > Merch`.

## Catalog Cache

`fetchCatalogItems()` uses a backend in-memory cache stored on `globalThis`.

- Cache TTL: 5 minutes.
- In-flight Square requests are shared so concurrent requests do not stampede Square.
- The cache is per server runtime/instance. It is not browser storage and is not shared between separate users' browsers.
- Server-rendered pages still receive catalog data before HTML is sent, so the cache does not prevent search engines from seeing rendered content. The tradeoff is freshness: catalog changes may take up to 5 minutes to appear.

In development, clear the cache with:

```bash
curl -X POST http://localhost:3000/api/dev/clear-square-cache
```

The cache-clear endpoint returns `404` in production.

## Availability Cache

`fetchAvailability()` uses the same backend in-memory pattern for Square booking availability.

- Cache TTL: 6 hours.
- In-flight Square requests are shared so preloading and week navigation do not stampede Square.
- `/book` preloads a rolling 3-week window of availability for all free trial classes after the page loads.
- The cache is per server runtime/instance, so a cold runtime still needs to ask Square once for each class/date pair.

## Admin Member List

`/admin/members` is a staff-only list of every member. **Square is the only record of billing**: membership status, plan, paid-through and next bill dates, pauses, overdue invoices and pre-paid expiry are read live from Square (subscriptions, recurring and one-off invoices, and website payments), the same way as the dashboard. The `thelab` D1 database keeps only what Square doesn't have:

- **People** who train, with kids shown under their parent's contact details, and emergency contacts.
- **Waivers**: the latest signature per person (date, and whether it was signed on the website).
- **Member photos.**
- **Memberships bought on the site**: who trains and who pays (Square only knows the payer, e.g. a parent buying for a child), linked by Square subscription or payment id.
- **Trial bookings** made on the site.

Each Square membership is matched to a person on the site by a membership bought on the site, then by Square customer ID, then by email (preferring the adult whose name matches). Square customers with no match (e.g. joined at the front desk and never signed online) still show, with Square's name and contact details, as missing a waiver.

Square data is kept for 5 minutes in Cloudflare's edge cache (not the database) so filters and repeat visits are quick; **Refresh from Square** on the dashboard or member list clears it. If Square doesn't answer, the member list still shows people, waivers and photos, with a warning. Nothing is written to Square.

### Member photos

Membership sign-ups (monthly subscriptions and pre-paid plans, not free trials or `/waiver`) require a photo of whoever trains, so coaches can recognise members at check-in. It's taken with the phone camera or chosen from the library on the waiver step, resized in the browser to a JPEG of at most 640px (usually under 80 KB) and saved in the `member_photos` table (one per person, a new one replaces the old) before the card is charged. Staff see it on `/admin/members`; the image is served by `/api/admin/photos/<person id>`, which needs a staff sign-in like the rest of `/api/admin`.

Before deploying this, apply the migration to the production database:

```bash
npx wrangler d1 migrations apply thelab --remote
```

### Signing a waiver on its own

`/waiver` lets anyone sign the waiver without booking or buying (people who join at the front desk, or who already train): for themselves, or as a parent for a child, with "Sign for another child" for siblings. Signatures go into the same `waivers` table as online sign-ups. The old Google Form is no longer linked from the site.

### Importing old Google Form waivers

Waivers signed on the old Google Form (THE JIU-JITSU LAB WAIVER) are brought in from a CSV export:

1. Open the form's responses sheet (owned by admin@labjiujitsu.com) and choose **File → Download → Comma-separated values (.csv)**.
2. On `/admin/members`, press **Import Google Form waivers (CSV)** and pick the file.

Each response is saved as a signature against the Google Form waiver version, with its original timestamp (read as Toronto time). It's matched to an existing adult with the same email whose first name agrees (e.g. Matt/Matthew); otherwise a new person is created. Responses whose email is on file under a different name (often a parent filling it in for a child) are added as new people and listed after the import, so staff can check them. Contact details only fill blanks. Rows already imported are skipped, so uploading the same or a newer export again is safe. The CSV is read once and not stored.

### Staff sign-in

`/admin` pages and `/api/admin` routes need a staff sign-in at `/admin/login` (email and password). Signed-out visitors are sent to the sign-in page; the APIs answer 401.

- Passwords are stored only as PBKDF2-SHA256 hashes in `staff_users`. The sign-in cookie (HttpOnly, 30 days) holds a random token; `staff_sessions` stores only its SHA-256.
- 5 wrong passwords for one email (or 30 from one IP address) within 15 minutes lock that email (or address) out for 15 minutes.
- There's no email service, so there are no reset links: the owner resets passwords with the command below.

Manage staff from this folder (`--remote` is the live site; use `--local` for `npm run dev`). Passwords are typed at a hidden prompt and must be at least 10 characters:

```bash
node scripts/staff.mjs add someone@labjiujitsu.com "Full Name" --remote
node scripts/staff.mjs password someone@labjiujitsu.com --remote   # reset; signs them out everywhere
node scripts/staff.mjs disable someone@labjiujitsu.com --remote    # block sign-in; signs them out
node scripts/staff.mjs enable someone@labjiujitsu.com --remote
node scripts/staff.mjs list --remote
```

The production database needs migrations 0003 (photos) and 0004 (staff sign-in) before this code is deployed: `npx wrangler d1 migrations apply thelab --remote`.

In local development the list reads the local database copy under `.wrangler/state`; add a local account with `--local` to sign in.
