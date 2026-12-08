-- Square is the only record of billing: the dashboard and member list now read
-- status, dates, pauses, overdue invoices and pre-paid expiry live from Square.
-- This removes the copy that "Sync from Square" and the Square webhook kept.
--
-- Kept: people (including those first added from Square customers, which link a
-- Square customer to a person), waivers, photos, and membership rows that say
-- who trains on a Square subscription or payment.
--
-- Apply only after the code that no longer uses these columns is deployed.

-- Invoice memberships copied from Square: Square has all of it.
DELETE FROM memberships WHERE square_source_key IS NOT NULL;

DROP INDEX IF EXISTS memberships_square_source_key;
ALTER TABLE memberships DROP COLUMN square_source_key;
ALTER TABLE memberships DROP COLUMN billing;
ALTER TABLE memberships DROP COLUMN next_billing_date;
ALTER TABLE memberships DROP COLUMN paused_from;
ALTER TABLE memberships DROP COLUMN resumes_on;
ALTER TABLE memberships DROP COLUMN overdue_since;
ALTER TABLE memberships DROP COLUMN overdue_cents;
ALTER TABLE memberships DROP COLUMN people_count;
ALTER TABLE memberships DROP COLUMN period_months;

-- Last sync time and sync lock.
DROP TABLE IF EXISTS app_state;
-- Square webhook events (the webhook is gone).
DROP TABLE IF EXISTS square_events;
