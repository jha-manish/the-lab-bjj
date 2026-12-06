-- Migration number: 0004 	 Staff accounts and sign-in sessions for /admin
--
-- Passwords are stored as PBKDF2-SHA256 hashes ("pbkdf2-sha256$<iterations>$<salt>$<hash>", base64),
-- never in plain text. Session cookies hold a random token; only its SHA-256 is stored here.
-- Staff are added and reset with `node scripts/staff.mjs` (see README).

CREATE TABLE staff_users (
  id             TEXT PRIMARY KEY,
  email          TEXT NOT NULL,
  name           TEXT NOT NULL,
  password_hash  TEXT NOT NULL,
  disabled       INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  last_login_at  TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX staff_users_email ON staff_users (lower(email));

CREATE TABLE staff_sessions (
  token_hash  TEXT PRIMARY KEY,
  staff_id    TEXT NOT NULL REFERENCES staff_users(id),
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  ip_address  TEXT,
  user_agent  TEXT
);
CREATE INDEX staff_sessions_staff ON staff_sessions (staff_id);

-- Failed sign-ins, keyed 'email:<address>' or 'ip:<address>', for lockouts.
CREATE TABLE login_attempts (
  key              TEXT PRIMARY KEY,
  failures         INTEGER NOT NULL,
  first_failed_at  TEXT NOT NULL,
  locked_until     TEXT
);
