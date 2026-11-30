-- Migration number: 0001 	 Initial member, waiver, membership and booking schema
--
-- Square stays the payment engine (cards, recurring billing, HST, refunds).
-- This database is the source of truth for people, waivers, memberships
-- (mirrored from Square) and bookings.
--
-- Conventions: ids are TEXT uuids (except waiver_versions), dates are TEXT
-- ('YYYY-MM-DD' for dates, ISO 8601 UTC for timestamps), money is integer cents.

-- Everyone: adults who train, kids, and parents who only pay.
CREATE TABLE people (
  id                      TEXT PRIMARY KEY,
  first_name              TEXT NOT NULL,
  last_name               TEXT NOT NULL,
  email                   TEXT,                       -- kids usually have none
  phone                   TEXT,
  date_of_birth           TEXT,                       -- 'YYYY-MM-DD'
  guardian_id             TEXT REFERENCES people(id), -- set for kids: their parent/guardian
  square_customer_id      TEXT,                       -- set for whoever pays
  emergency_contact_name  TEXT,
  emergency_contact_phone TEXT,
  notes                   TEXT,                       -- staff notes
  created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (guardian_id IS NULL OR guardian_id <> id)
);
CREATE UNIQUE INDEX people_square_customer ON people (square_customer_id) WHERE square_customer_id IS NOT NULL;
CREATE INDEX people_email ON people (lower(email));
CREATE INDEX people_phone ON people (phone);
CREATE INDEX people_guardian ON people (guardian_id);

-- The exact waiver text for each version, so every signature can be traced to what was agreed.
CREATE TABLE waiver_versions (
  id           INTEGER PRIMARY KEY,
  label        TEXT NOT NULL UNIQUE,   -- e.g. '2026-12'
  body         TEXT NOT NULL,          -- full waiver text as shown to the signer
  body_sha256  TEXT NOT NULL,
  is_current   INTEGER NOT NULL DEFAULT 0 CHECK (is_current IN (0, 1)),
  published_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- At most one current version.
CREATE UNIQUE INDEX waiver_versions_one_current ON waiver_versions (is_current) WHERE is_current = 1;

-- One row per signature. Rows are never edited; re-signing adds a new row.
CREATE TABLE waivers (
  id                TEXT PRIMARY KEY,
  person_id         TEXT NOT NULL REFERENCES people(id),  -- who trains
  signed_by_id      TEXT NOT NULL REFERENCES people(id),  -- themself, or their guardian
  waiver_version_id INTEGER NOT NULL REFERENCES waiver_versions(id),
  signature_name    TEXT NOT NULL,                        -- typed full name
  signed_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ip_address        TEXT,
  user_agent        TEXT,
  source            TEXT NOT NULL CHECK (source IN ('web', 'front_desk', 'google_form_import'))
);
CREATE INDEX waivers_person ON waivers (person_id, signed_at);

-- Signatures are legal records: block edits. (Deletes stay possible for privacy/erasure requests.)
CREATE TRIGGER waivers_no_update BEFORE UPDATE ON waivers
BEGIN
  SELECT RAISE(ABORT, 'waivers are append-only; insert a new signature instead');
END;

-- Anything that lets someone train: subscriptions, pre-paid plans, drop-ins, comps.
CREATE TABLE memberships (
  id                       TEXT PRIMARY KEY,
  person_id                TEXT NOT NULL REFERENCES people(id), -- who trains
  payer_id                 TEXT NOT NULL REFERENCES people(id), -- who pays
  kind                     TEXT NOT NULL CHECK (kind IN ('subscription', 'prepaid', 'drop_in', 'comp')),
  plan_name                TEXT NOT NULL,
  status                   TEXT NOT NULL CHECK (status IN ('active', 'paused', 'pending', 'cancelled', 'expired')),
  start_date               TEXT,
  end_date                 TEXT,          -- pre-paid end date, or cancellation date
  paid_through_date        TEXT,          -- from Square for subscriptions
  price_cents              INTEGER,
  currency                 TEXT NOT NULL DEFAULT 'CAD',
  square_subscription_id   TEXT UNIQUE,   -- subscriptions
  square_plan_variation_id TEXT,
  square_payment_id        TEXT UNIQUE,   -- pre-paid / drop-in purchases
  last_synced_at           TEXT,          -- last time Square confirmed this row
  created_at               TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at               TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX memberships_person ON memberships (person_id, status);
CREATE INDEX memberships_payer ON memberships (payer_id);
CREATE INDEX memberships_status ON memberships (status);

-- Trial and class bookings made on the site (time slots still live in Square).
CREATE TABLE bookings (
  id                TEXT PRIMARY KEY,
  person_id         TEXT NOT NULL REFERENCES people(id),
  square_booking_id TEXT UNIQUE,
  class_name        TEXT NOT NULL,
  starts_at         TEXT NOT NULL,
  is_trial          INTEGER NOT NULL DEFAULT 0 CHECK (is_trial IN (0, 1)),
  status            TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled', 'attended', 'no_show')),
  utm_source        TEXT,
  utm_medium        TEXT,
  utm_campaign      TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX bookings_person ON bookings (person_id);
CREATE INDEX bookings_starts_at ON bookings (starts_at);

-- Every Square webhook received, so none is processed twice and there's an audit trail.
CREATE TABLE square_events (
  event_id     TEXT PRIMARY KEY,   -- Square's own event id
  type         TEXT NOT NULL,      -- e.g. 'subscription.updated'
  payload      TEXT NOT NULL,      -- raw JSON body
  received_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  processed_at TEXT,
  error        TEXT
);
CREATE INDEX square_events_unprocessed ON square_events (received_at) WHERE processed_at IS NULL;
