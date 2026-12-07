-- Migration number: 0005 	 How each membership is billed, and its renewal dates
--
-- Square bills memberships four ways; the member list now shows all of them:
--   'square_subscription'  Square subscription (sold on the site)
--   'recurring_invoice'    recurring invoice set up in the Square dashboard
--   'invoice'              one-off Square invoice (often pre-paid 3/6/12 months)
--   'website'              card payment on the site (pre-paid, or a single month)
--
-- paid_through_date is the last day covered by what's been paid.
-- next_billing_date is when Square will next bill (NULL when nothing is scheduled).
-- Additive only: existing rows keep working, and the next Square sync fills these in.

ALTER TABLE memberships ADD COLUMN billing TEXT
  CHECK (billing IS NULL OR billing IN ('square_subscription', 'recurring_invoice', 'invoice', 'website'));
ALTER TABLE memberships ADD COLUMN next_billing_date TEXT;
-- Subscriptions with a scheduled pause: billing stops on paused_from and restarts on resumes_on.
ALTER TABLE memberships ADD COLUMN paused_from TEXT;
ALTER TABLE memberships ADD COLUMN resumes_on TEXT;
-- Unpaid Square invoices past their due date.
ALTER TABLE memberships ADD COLUMN overdue_since TEXT;
ALTER TABLE memberships ADD COLUMN overdue_cents INTEGER;
-- People covered (e.g. "Youth membership ×2" on one invoice for two kids).
ALTER TABLE memberships ADD COLUMN people_count INTEGER NOT NULL DEFAULT 1;
-- Identifies invoice-billed memberships: 'series:<invoice series>:<plan type>' or 'invoice:<id>:<plan type>'.
ALTER TABLE memberships ADD COLUMN square_source_key TEXT;
CREATE UNIQUE INDEX memberships_square_source_key ON memberships (square_source_key) WHERE square_source_key IS NOT NULL;
-- Months each payment covers: 1 for monthly billing, 3/6/12 for pre-paid.
ALTER TABLE memberships ADD COLUMN period_months INTEGER;

-- Small settings/state values, e.g. when Square was last synced.
CREATE TABLE app_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
