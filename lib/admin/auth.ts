// Staff sign-in for /admin: accounts, sessions and lockouts, all in D1.
//
// - The session cookie holds a random 32-byte token; the database stores only
//   its SHA-256, so a leaked database can't be used to sign in.
// - Sessions last 30 days. Signing out, resetting a password or disabling an
//   account ends them.
// - 5 wrong passwords for one email (or 30 from one IP) within 15 minutes
//   locks that email (or IP) out for 15 minutes.

import type { D1Database } from '@/lib/db'
import { DUMMY_PASSWORD_HASH, verifyPassword } from '@/lib/admin/passwords'

export const SESSION_COOKIE = 'lab_staff_session'
export const SESSION_DAYS = 30
const LOCK_MINUTES = 15
const MAX_FAILURES = { email: 5, ip: 30 }

export interface StaffUser {
  id: string
  email: string
  name: string
}

function toHex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function sha256Hex(value: string) {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return toHex(bytes.buffer)
}

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

export async function createSession(
  db: D1Database,
  staffId: string,
  meta: { ipAddress?: string | null; userAgent?: string | null } = {},
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000)
  await db.batch([
    db.prepare('DELETE FROM staff_sessions WHERE expires_at < ?').bind(now.toISOString()),
    db
      .prepare(
        `INSERT INTO staff_sessions (token_hash, staff_id, created_at, expires_at, ip_address, user_agent)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(await sha256Hex(token), staffId, now.toISOString(), expiresAt.toISOString(), meta.ipAddress ?? null, meta.userAgent?.slice(0, 300) ?? null),
    db.prepare('UPDATE staff_users SET last_login_at = ? WHERE id = ?').bind(now.toISOString(), staffId),
  ])
  return { token, expiresAt }
}

/** The signed-in staff member for a session token, or null if it's missing, expired or the account is disabled. */
export async function getSessionStaff(db: D1Database, token: string | undefined): Promise<StaffUser | null> {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null
  return db
    .prepare(
      `SELECT u.id, u.email, u.name FROM staff_sessions s JOIN staff_users u ON u.id = s.staff_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
    )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<StaffUser>()
}

export async function deleteSession(db: D1Database, token: string | undefined) {
  if (!token) return
  await db.prepare('DELETE FROM staff_sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run()
}

type LoginResult = { ok: true; staff: StaffUser } | { ok: false; reason: 'invalid' } | { ok: false; reason: 'locked'; retryAfterMinutes: number }

async function lockedFor(db: D1Database, keys: string[], now: Date): Promise<number> {
  const rows = await db
    .prepare(`SELECT locked_until FROM login_attempts WHERE key IN (${keys.map(() => '?').join(', ')}) AND locked_until > ?`)
    .bind(...keys, now.toISOString())
    .all<{ locked_until: string }>()
  const until = Math.max(0, ...rows.results.map((r) => new Date(r.locked_until).getTime()))
  return until > now.getTime() ? Math.ceil((until - now.getTime()) / 60000) : 0
}

async function recordFailure(db: D1Database, key: string, limit: number, now: Date) {
  const windowStart = new Date(now.getTime() - LOCK_MINUTES * 60000).toISOString()
  const lockUntil = new Date(now.getTime() + LOCK_MINUTES * 60000).toISOString()
  // Start a new count if the last one is older than the window; lock once the limit is reached.
  await db
    .prepare(
      `INSERT INTO login_attempts (key, failures, first_failed_at, locked_until) VALUES (?1, 1, ?2, CASE WHEN 1 >= ?3 THEN ?4 END)
       ON CONFLICT (key) DO UPDATE SET
         failures = CASE WHEN login_attempts.first_failed_at < ?5 THEN 1 ELSE login_attempts.failures + 1 END,
         first_failed_at = CASE WHEN login_attempts.first_failed_at < ?5 THEN ?2 ELSE login_attempts.first_failed_at END,
         locked_until = CASE
           WHEN (CASE WHEN login_attempts.first_failed_at < ?5 THEN 1 ELSE login_attempts.failures + 1 END) >= ?3 THEN ?4
           ELSE login_attempts.locked_until END`,
    )
    .bind(key, now.toISOString(), limit, lockUntil, windowStart)
    .run()
}

/** Checks an email and password, applying lockouts. Never says whether the email exists. */
export async function attemptLogin(db: D1Database, emailInput: string, password: string, ipAddress: string | null): Promise<LoginResult> {
  const email = normalizeEmail(emailInput)
  const now = new Date()
  const emailKey = `email:${email}`
  const ipKey = ipAddress ? `ip:${ipAddress}` : null
  const keys = ipKey ? [emailKey, ipKey] : [emailKey]

  const locked = await lockedFor(db, keys, now)
  if (locked > 0) return { ok: false, reason: 'locked', retryAfterMinutes: locked }

  const user = await db
    .prepare('SELECT id, email, name, password_hash, disabled FROM staff_users WHERE lower(email) = ?')
    .bind(email)
    .first<StaffUser & { password_hash: string; disabled: number }>()

  // Always run the hash, so a missing account takes as long as a wrong password.
  const passwordOk = await verifyPassword(password, user?.password_hash ?? DUMMY_PASSWORD_HASH)
  if (!user || user.disabled || !passwordOk) {
    await recordFailure(db, emailKey, MAX_FAILURES.email, now)
    if (ipKey) await recordFailure(db, ipKey, MAX_FAILURES.ip, now)
    return { ok: false, reason: 'invalid' }
  }

  await db.prepare('DELETE FROM login_attempts WHERE key = ?').bind(emailKey).run()
  return { ok: true, staff: { id: user.id, email: user.email, name: user.name } }
}
