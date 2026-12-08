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

`/admin/members` is a staff-only list of every member, read from the `thelab` D1 database:

- **People** who train, with kids shown under their parent's contact details.
- **Memberships**: subscriptions and pre-paid plans bought on the site, and Square subscriptions copied in with **Sync from Square**. Pre-paid memberships show as Expired once their end date passes.
- **Waivers**: the latest signature per person (date, and whether it was signed on the website).
- **Trial bookings** made on the site.

Press **Sync from Square** to copy in every Square subscription at the gym's location and refresh status, plan, paid-through and cancellation dates. It only adds and updates rows in the database; nothing is deleted and nothing is written to Square. New subscriptions are matched to an existing person by Square customer ID, then by email (preferring the person whose name matches, when several share an email).

### Square webhooks (automatic updates)

`/api/square/webhook` keeps the member list current without pressing **Sync from Square**:

- **Subscription events** (new, cancel, pause, resume, plan change, or a subscription invoice paid) re-read that one subscription from Square and update it straight away.
- **Invoice and payment events** (a recurring or one-off invoice published, paid, cancelled, refunded or failing to charge, or any completed payment) run the full **Sync from Square** in the background, which covers invoice memberships and pre-paid plans. The endpoint answers Square at once, since the full sync takes several seconds. Only one full sync runs at a time; events that arrive during one make it run once more, and an event older than the last sync is skipped.

Every event is stored in the `square_events` table and processed once. If a subscription update fails the endpoint replies with an error so Square retries (for up to 24 hours); a failed background sync keeps the error on the event and is caught up by the next event or **Sync from Square**.

Changes that come only from the date passing (an invoice becoming overdue, a pre-paid plan running out) don't send an event, so the list picks them up at the next event or **Sync from Square**. The dashboard reads Square live, so it's always current.

Setup, once:

1. In the [Square Developer Console](https://developer.squareup.com/apps), open the app whose access token the site uses → **Webhooks → Subscriptions → Add subscription** (Production).
2. URL: `https://labjiujitsu.com/api/square/webhook` (exactly the address the site is served from).
3. Events: `subscription.created`, `subscription.updated`, `invoice.payment_made`, `invoice.published`, `invoice.canceled`, `invoice.deleted`, `invoice.refunded`, `invoice.scheduled_charge_failed`, `payment.updated`.
4. Save, then copy the subscription's **Signature key**.
5. In Cloudflare Pages → the project → **Settings → Variables and Secrets** (Production), add:
   - `SQUARE_WEBHOOK_SIGNATURE_KEY` = the signature key (as a secret)
   - `SQUARE_WEBHOOK_URL` = `https://labjiujitsu.com/api/square/webhook` (the same URL as step 2; the signature covers it)
6. Redeploy, then use **Send test event** in Square: it should get a 200. (Test events use made-up ids, so nothing changes in the database.)

The webhook must stay reachable without a staff sign-in; it checks Square's signature instead.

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
