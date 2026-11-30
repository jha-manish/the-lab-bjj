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

`/admin/members` is a staff-only list of every member. It joins:

- **Square subscriptions** at the gym's location (plan, status, start date, paid-through date), and
- **Waiver / membership Google Form responses** (waiver date, emergency contact), matched by email, then phone.

People with a Square subscription but no form submission show as "Missing waiver"; people who filled in the form but have no subscription (trial students, drop-ins, pre-paid or cash members) show as "No subscription". Pre-paid one-time memberships are not Square subscriptions, so they only appear through the form for now.

### 1. Lock it down with Cloudflare Access (required)

The page returns 404 in production until this is set up.

1. Cloudflare dashboard → **Zero Trust** → Access → Applications → **Add an application** → Self-hosted.
2. Application domain: `labjiujitsu.com`, path `admin` (add a second entry for the `the-lab-bjj.pages.dev` domain, same path).
3. Policy: **Allow**, Include → Emails → `admin@labjiujitsu.com` (plus any other staff). Identity provider: Google or one-time PIN.
4. Copy the application's **Application Audience (AUD) Tag**, and your team domain (`<team>.cloudflareaccess.com`).
5. Pages project → Settings → Variables (Production), add:
   - `CF_ACCESS_TEAM_DOMAIN` = `<team>.cloudflareaccess.com`
   - `CF_ACCESS_AUD` = the AUD tag
   - optional `ADMIN_EMAILS` = comma-separated extra allowlist checked by the site itself

The site verifies Access's signed token on every request, so the page stays closed even if the Access app is removed.

### 2. Connect the form responses sheet (for waiver + emergency contact columns)

1. In the form (owned by `admin@labjiujitsu.com`) → Responses → **Link to Sheets**, if it isn't already. Note the sheet's ID from its URL: `/spreadsheets/d/<ID>/edit`.
2. Google Cloud console → create a project → enable the **Google Sheets API** → IAM → Service Accounts → create one (no roles needed) → Keys → Add key → JSON.
3. Share the responses sheet with the service account's email as **Viewer**.
4. Pages project variables (Production, mark the key as a secret):
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL` = `client_email` from the JSON
   - `GOOGLE_SERVICE_ACCOUNT_KEY` = `private_key` from the JSON (the whole `-----BEGIN PRIVATE KEY-----` block)
   - `MEMBERS_SHEET_ID` = the sheet ID
   - optional `MEMBERS_SHEET_RANGE` if the responses tab isn't named `Form Responses 1`

Columns are found by header name (Timestamp, Email Address, Name, Phone Number, Emergency Contact, Emergency Contact Phone Number), so reordering the form is fine; renaming those questions needs a matching change in `lib/admin/form-responses.ts`.

In local development (`npm run dev`) the Access check is skipped, and the same `GOOGLE_*` / `MEMBERS_*` variables can go in `.env.local`.
