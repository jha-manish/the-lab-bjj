// Records signed waivers, the people they cover, and site bookings in D1.

import type { D1Database, D1PreparedStatement } from '@/lib/db'
import { nowIso } from '@/lib/db'

export interface WaiverSubmission {
  waiverVersionId: number
  /** Present when the person training is a child of the booker. */
  child?: { firstName: string; lastName: string; dateOfBirth: string }
  emergencyContactName: string
  emergencyContactPhone: string
  /** Typed full name of the person signing (the booker). */
  signatureName: string
  agreed: boolean
}

export interface Booker {
  name: string
  email: string
  phone: string
  squareCustomerId?: string
}

export interface CurrentWaiver {
  id: number
  label: string
  body: string
}

export class WaiverValidationError extends Error {}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function clean(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : ''
}

export function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function splitName(fullName: string): { firstName: string; lastName: string } {
  const [firstName, ...rest] = clean(fullName).split(' ')
  return { firstName: firstName ?? '', lastName: rest.join(' ') }
}

/** Throws WaiverValidationError with a message safe to show the visitor. */
export function parseWaiverSubmission(raw: unknown, opts: { requireChild: boolean; bookerName: string }): WaiverSubmission {
  if (!raw || typeof raw !== 'object') throw new WaiverValidationError('Please complete and sign the waiver.')
  const r = raw as Record<string, unknown>

  if (r.agreed !== true) throw new WaiverValidationError('Please tick the box to agree to the waiver.')

  const waiverVersionId = Number(r.waiverVersionId)
  if (!Number.isInteger(waiverVersionId) || waiverVersionId < 1) throw new WaiverValidationError('Please reload the page and sign the waiver again.')

  const emergencyContactName = clean(r.emergencyContactName)
  const emergencyContactPhone = clean(r.emergencyContactPhone, 40)
  if (!emergencyContactName) throw new WaiverValidationError('Please add an emergency contact name.')
  if (emergencyContactPhone.replace(/\D/g, '').length < 10) throw new WaiverValidationError('Please add a valid emergency contact phone number.')

  const signatureName = clean(r.signatureName)
  if (!signatureName || normalizeName(signatureName) !== normalizeName(opts.bookerName)) {
    throw new WaiverValidationError('Please type your full name exactly as entered above to sign.')
  }

  let child: WaiverSubmission['child']
  if (opts.requireChild) {
    const c = (r.child ?? {}) as Record<string, unknown>
    const firstName = clean(c.firstName)
    const lastName = clean(c.lastName)
    const dateOfBirth = clean(c.dateOfBirth, 10)
    if (!firstName || !lastName) throw new WaiverValidationError("Please add your child's first and last name.")
    if (!DATE_RE.test(dateOfBirth)) throw new WaiverValidationError("Please add your child's date of birth.")
    const dob = new Date(`${dateOfBirth}T12:00:00Z`)
    const ageYears = (Date.now() - dob.getTime()) / (365.2425 * 24 * 3600 * 1000)
    if (Number.isNaN(ageYears) || ageYears < 2 || ageYears > 18) throw new WaiverValidationError("Please check your child's date of birth.")
    child = { firstName, lastName, dateOfBirth }
  }

  return { waiverVersionId, child, emergencyContactName, emergencyContactPhone, signatureName, agreed: true }
}

export async function getCurrentWaiver(db: D1Database): Promise<CurrentWaiver | null> {
  return db.prepare('SELECT id, label, body FROM waiver_versions WHERE is_current = 1').first<CurrentWaiver>()
}

type PersonRow = { id: string; square_customer_id: string | null }

async function findBooker(db: D1Database, booker: Booker): Promise<PersonRow | null> {
  if (booker.squareCustomerId) {
    const bySquare = await db
      .prepare('SELECT id, square_customer_id FROM people WHERE square_customer_id = ?')
      .bind(booker.squareCustomerId)
      .first<PersonRow>()
    if (bySquare) return bySquare
  }
  return db
    .prepare(
      `SELECT id, square_customer_id FROM people
       WHERE lower(email) = lower(?) AND guardian_id IS NULL
       ORDER BY (square_customer_id IS NULL), created_at LIMIT 1`,
    )
    .bind(booker.email)
    .first<PersonRow>()
}

/**
 * Finds or creates the booker (and child, if any), and records the signature.
 * All writes go in one D1 batch, so they either all happen or none do.
 */
export async function recordWaiver(
  db: D1Database,
  input: { booker: Booker; waiver: WaiverSubmission; ipAddress?: string | null; userAgent?: string | null },
): Promise<{ bookerId: string; participantId: string; waiverId: string }> {
  const { booker, waiver } = input

  const current = await getCurrentWaiver(db)
  if (!current) throw new Error('No current waiver version in the database')
  if (current.id !== waiver.waiverVersionId) {
    throw new WaiverValidationError('Our waiver was just updated. Please reload the page and sign the new version.')
  }

  const now = nowIso()
  const statements: D1PreparedStatement[] = []
  const { firstName, lastName } = splitName(booker.name)
  const isSelf = !waiver.child

  // Booker
  const existing = await findBooker(db, booker)
  const bookerId = existing?.id ?? crypto.randomUUID()
  if (existing) {
    statements.push(
      db
        .prepare(
          `UPDATE people SET first_name = ?, last_name = ?, email = ?, phone = ?,
             square_customer_id = COALESCE(square_customer_id, ?),
             emergency_contact_name = CASE WHEN ? THEN ? ELSE emergency_contact_name END,
             emergency_contact_phone = CASE WHEN ? THEN ? ELSE emergency_contact_phone END,
             updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          firstName, lastName, booker.email, booker.phone,
          booker.squareCustomerId ?? null,
          isSelf ? 1 : 0, waiver.emergencyContactName,
          isSelf ? 1 : 0, waiver.emergencyContactPhone,
          now, bookerId,
        ),
    )
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO people (id, first_name, last_name, email, phone, square_customer_id,
             emergency_contact_name, emergency_contact_phone, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          bookerId, firstName, lastName, booker.email, booker.phone, booker.squareCustomerId ?? null,
          isSelf ? waiver.emergencyContactName : null, isSelf ? waiver.emergencyContactPhone : null,
          now, now,
        ),
    )
  }

  // Child (participant), matched to an existing child of this guardian by name.
  let participantId = bookerId
  if (waiver.child) {
    const existingChild = existing
      ? await db
          .prepare(
            `SELECT id FROM people WHERE guardian_id = ?
               AND lower(first_name) = lower(?) AND lower(last_name) = lower(?) LIMIT 1`,
          )
          .bind(bookerId, waiver.child.firstName, waiver.child.lastName)
          .first<{ id: string }>()
      : null
    participantId = existingChild?.id ?? crypto.randomUUID()
    if (existingChild) {
      statements.push(
        db
          .prepare(
            `UPDATE people SET date_of_birth = ?, emergency_contact_name = ?, emergency_contact_phone = ?, updated_at = ?
             WHERE id = ?`,
          )
          .bind(waiver.child.dateOfBirth, waiver.emergencyContactName, waiver.emergencyContactPhone, now, participantId),
      )
    } else {
      statements.push(
        db
          .prepare(
            `INSERT INTO people (id, first_name, last_name, date_of_birth, guardian_id,
               emergency_contact_name, emergency_contact_phone, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            participantId, waiver.child.firstName, waiver.child.lastName, waiver.child.dateOfBirth, bookerId,
            waiver.emergencyContactName, waiver.emergencyContactPhone, now, now,
          ),
      )
    }
  }

  const waiverId = crypto.randomUUID()
  statements.push(
    db
      .prepare(
        `INSERT INTO waivers (id, person_id, signed_by_id, waiver_version_id, signature_name, signed_at, ip_address, user_agent, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'web')`,
      )
      .bind(
        waiverId, participantId, bookerId, waiver.waiverVersionId, waiver.signatureName, now,
        input.ipAddress ?? null, input.userAgent?.slice(0, 500) ?? null,
      ),
  )

  await db.batch(statements)
  return { bookerId, participantId, waiverId }
}

export async function recordBooking(
  db: D1Database,
  input: {
    personId: string
    squareBookingId: string
    className: string
    startsAt: string
    isTrial: boolean
    utmSource?: string
    utmMedium?: string
    utmCampaign?: string
  },
) {
  await db
    .prepare(
      `INSERT INTO bookings (id, person_id, square_booking_id, class_name, starts_at, is_trial, utm_source, utm_medium, utm_campaign)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(), input.personId, input.squareBookingId, input.className, input.startsAt,
      input.isTrial ? 1 : 0, input.utmSource ?? null, input.utmMedium ?? null, input.utmCampaign ?? null,
    )
    .run()
}
