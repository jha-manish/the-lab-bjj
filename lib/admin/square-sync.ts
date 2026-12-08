// Copies memberships billed in Square into D1, so the member list (which reads
// only D1) shows everyone who pays, with how they're billed and their dates.
//
// - Square subscriptions: matched by square_subscription_id (also used by the webhook).
// - Recurring and one-off Square invoices, and website membership payments:
//   worked out by lib/admin/membership-stats.ts, matched by square_source_key
//   (invoices) or square_payment_id (website payments).
//
// Existing rows get status, plan and dates refreshed; who trains/pays is kept,
// so a kid's membership signed up on the site stays on the kid. New rows are
// attached to the person with that Square customer id, else an adult with the
// same email, else a new person made from the Square customer. Contact details
// are only filled in, never overwritten.
//
// Nothing is deleted, and nothing is written back to Square.

import type { D1Database, D1PreparedStatement } from '@/lib/db'
import { membershipStatusFromSquare, torontoDate, type MembershipStatus } from '@/lib/memberships'
import type { SquareCustomer, SquareMembersData } from '@/lib/admin/square-members'
import { namesAgree } from '@/lib/admin/waiver-import'
import { computeMembershipStats, loadMembershipSquareData, type Arrangement } from '@/lib/admin/membership-stats'

export interface SyncResult {
  subscriptions: number
  membershipsAdded: number
  membershipsUpdated: number
  peopleAdded: number
  peopleLinked: number
}

export interface FullSyncResult extends SyncResult {
  invoiceMemberships: number
  websiteMemberships: number
  skipped: number
}

function addDays(date: string, days: number) {
  const t = new Date(`${date}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + days)
  return t.toISOString().slice(0, 10)
}

function splitCustomerName(name: string | undefined, email: string | undefined) {
  const clean = name?.trim().replace(/\s+/g, ' ')
  if (clean) {
    const [first, ...rest] = clean.split(' ')
    return { firstName: first, lastName: rest.join(' ') }
  }
  return { firstName: email?.split('@')[0] ?? 'Unknown', lastName: '' }
}

interface PersonRow {
  id: string
  first_name: string
  last_name: string
  email: string | null
  guardian_id: string | null
  square_customer_id: string | null
}

/**
 * Finds (or queues the creation of) the person for a Square customer. Writes are
 * pushed onto `statements` so everything lands in one batch.
 */
async function peopleLinker(db: D1Database, statements: D1PreparedStatement[], result: SyncResult, now: string) {
  const people = await db
    .prepare('SELECT id, first_name, last_name, email, guardian_id, square_customer_id FROM people ORDER BY created_at')
    .all<PersonRow>()

  const personBySquareId = new Map<string, string>()
  // Several people can share an email (e.g. a parent who filled the waiver form in for a child).
  const unlinkedAdultsByEmail = new Map<string, PersonRow[]>()
  for (const p of people.results) {
    if (p.square_customer_id) personBySquareId.set(p.square_customer_id, p.id)
    else if (p.email && !p.guardian_id) {
      const key = p.email.toLowerCase()
      unlinkedAdultsByEmail.set(key, [...(unlinkedAdultsByEmail.get(key) ?? []), p])
    }
  }

  return (customerId: string, customer: SquareCustomer | undefined, fallbackName?: string): string => {
    const known = personBySquareId.get(customerId)
    if (known) return known

    const email = customer?.email?.toLowerCase()
    const name = customer?.name ?? fallbackName
    const candidates = email ? (unlinkedAdultsByEmail.get(email) ?? []) : []
    const byEmail = (name && candidates.find((p) => namesAgree(name, p))) || candidates[0]
    let personId: string
    if (byEmail) {
      personId = byEmail.id
      unlinkedAdultsByEmail.set(email!, candidates.filter((p) => p !== byEmail))
      statements.push(
        db
          .prepare('UPDATE people SET square_customer_id = ?, phone = COALESCE(phone, ?), updated_at = ? WHERE id = ?')
          .bind(customerId, customer?.phone ?? null, now, personId),
      )
      result.peopleLinked++
    } else {
      personId = crypto.randomUUID()
      const { firstName, lastName } = splitCustomerName(name, email)
      statements.push(
        db
          .prepare(
            `INSERT INTO people (id, first_name, last_name, email, phone, square_customer_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(personId, firstName, lastName, email ?? null, customer?.phone ?? null, customerId, now, now),
      )
      result.peopleAdded++
    }
    personBySquareId.set(customerId, personId)
    return personId
  }
}

/** Square subscription → our row's fields. */
function subscriptionFields(sub: SquareMembersData['subscriptions'][number], today: string) {
  const pausedNow = !!sub.pausedFrom && sub.pausedFrom <= today && (!sub.resumesOn || sub.resumesOn > today)
  let status: MembershipStatus = membershipStatusFromSquare(sub.status)
  if (status === 'active' && pausedNow) status = 'paused'
  // charged_through_date is billed up to, not including; it's also the next bill unless a pause starts first.
  const paidThrough = sub.chargedThroughDate ? addDays(sub.chargedThroughDate, -1) : null
  let nextBill: string | null = sub.canceledDate || status === 'cancelled' || status === 'expired' ? null : (sub.chargedThroughDate ?? null)
  if (nextBill && sub.pausedFrom && sub.pausedFrom <= nextBill) nextBill = sub.resumesOn ?? null
  return {
    status,
    paidThrough,
    nextBill,
    endDate: sub.canceledDate ?? null,
    pausedFrom: sub.pausedFrom && (!sub.resumesOn || sub.resumesOn > today) ? sub.pausedFrom : null,
    resumesOn: sub.resumesOn && sub.resumesOn > today ? sub.resumesOn : null,
  }
}

export async function syncSquareSubscriptions(db: D1Database, square: SquareMembersData, today = torontoDate()): Promise<SyncResult> {
  const now = new Date().toISOString()
  const statements: D1PreparedStatement[] = []
  const result: SyncResult = { subscriptions: square.subscriptions.length, membershipsAdded: 0, membershipsUpdated: 0, peopleAdded: 0, peopleLinked: 0 }
  const [personFor, memberships] = await Promise.all([
    peopleLinker(db, statements, result, now),
    db
      .prepare('SELECT id, square_subscription_id FROM memberships WHERE square_subscription_id IS NOT NULL')
      .all<{ id: string; square_subscription_id: string }>(),
  ])
  const membershipBySubscription = new Map(memberships.results.map((m) => [m.square_subscription_id, m.id]))

  for (const sub of square.subscriptions) {
    const f = subscriptionFields(sub, today)
    const existingId = membershipBySubscription.get(sub.id)

    if (existingId) {
      statements.push(
        db
          .prepare(
            `UPDATE memberships SET plan_name = ?, status = ?, start_date = COALESCE(?, start_date),
               paid_through_date = ?, end_date = ?, next_billing_date = ?, paused_from = ?, resumes_on = ?,
               billing = 'square_subscription', period_months = 1, last_synced_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .bind(sub.planName, f.status, sub.startDate ?? null, f.paidThrough, f.endDate, f.nextBill, f.pausedFrom, f.resumesOn, now, now, existingId),
      )
      result.membershipsUpdated++
      continue
    }

    const personId = personFor(sub.customerId, square.customers.get(sub.customerId))
    statements.push(
      db
        .prepare(
          `INSERT INTO memberships (id, person_id, payer_id, kind, plan_name, status, start_date, end_date, paid_through_date,
             next_billing_date, paused_from, resumes_on, billing, period_months, square_subscription_id, last_synced_at, created_at, updated_at)
           VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, ?, ?, ?, ?, 'square_subscription', 1, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(), personId, personId, sub.planName, f.status, sub.startDate ?? null, f.endDate, f.paidThrough,
          f.nextBill, f.pausedFrom, f.resumesOn, sub.id, now, now, now,
        ),
    )
    membershipBySubscription.set(sub.id, 'pending-insert')
    result.membershipsAdded++
  }

  if (statements.length > 0) await db.batch(statements)
  return result
}

const ARRANGEMENT_STATUS: Record<Arrangement['status'], MembershipStatus> = {
  active: 'active',
  paused: 'paused',
  overdue: 'pending',
  ended: 'expired',
}

/**
 * Invoice-billed memberships (recurring and one-off) and website membership
 * payments, from computeMembershipStats().arrangements.
 */
export async function syncSquareBilledMemberships(
  db: D1Database,
  arrangements: Arrangement[],
  customers: Map<string, SquareCustomer>,
  /** When the Square data was read; stored as the last sync time. */
  syncedAt?: string,
): Promise<FullSyncResult> {
  const now = new Date().toISOString()
  const statements: D1PreparedStatement[] = []
  const result: FullSyncResult = {
    subscriptions: 0, membershipsAdded: 0, membershipsUpdated: 0, peopleAdded: 0, peopleLinked: 0,
    invoiceMemberships: 0, websiteMemberships: 0, skipped: 0,
  }
  const [personFor, bySource, byPayment] = await Promise.all([
    peopleLinker(db, statements, result, now),
    db.prepare('SELECT id, square_source_key FROM memberships WHERE square_source_key IS NOT NULL').all<{ id: string; square_source_key: string }>(),
    db.prepare('SELECT id, square_payment_id FROM memberships WHERE square_payment_id IS NOT NULL').all<{ id: string; square_payment_id: string }>(),
  ])
  const idBySource = new Map(bySource.results.map((r) => [r.square_source_key, r.id]))
  const idByPayment = new Map(byPayment.results.map((r) => [r.square_payment_id, r.id]))

  for (const a of arrangements) {
    if (a.squareSubscriptionId) continue // handled by syncSquareSubscriptions
    const website = !!a.squarePaymentId
    const billing = website ? 'website' : a.billing === 'Recurring invoice' ? 'recurring_invoice' : 'invoice'
    // Monthly recurring invoices behave like subscriptions; anything paid once for a set period is pre-paid.
    const kind = billing === 'recurring_invoice' && !a.prepaid ? 'subscription' : 'prepaid'
    const status = ARRANGEMENT_STATUS[a.status]
    const endDate = a.renews ? null : (a.coveredUntil ?? null)
    const priceCents = kind === 'prepaid' && a.paidCents > 0 ? Math.round(a.paidCents) : null
    const fields = [
      status, a.coveredUntil ?? null, endDate, a.nextInvoiceDate ?? null, a.overdueSince ?? null, a.overdueCents || null,
      a.people, a.months, billing,
    ]

    const existingId = website ? idByPayment.get(a.squarePaymentId!) : idBySource.get(a.key)
    if (existingId) {
      // Website rows recorded at checkout already have the right person, plan name and start; keep them.
      statements.push(
        db
          .prepare(
            `UPDATE memberships SET status = ?, paid_through_date = ?, end_date = ?, next_billing_date = ?, overdue_since = ?,
               overdue_cents = ?, people_count = ?, period_months = ?, billing = ?,
               plan_name = CASE WHEN ? THEN plan_name ELSE ? END,
               start_date = CASE WHEN ? THEN start_date ELSE ? END,
               last_synced_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .bind(...fields, website ? 1 : 0, a.plan, website ? 1 : 0, a.startDate, now, now, existingId),
      )
      result.membershipsUpdated++
    } else {
      if (!a.customerId) {
        result.skipped++
        continue
      }
      const personId = personFor(a.customerId, customers.get(a.customerId), a.name)
      statements.push(
        db
          .prepare(
            `INSERT INTO memberships (id, person_id, payer_id, kind, plan_name, status, paid_through_date, end_date, next_billing_date,
               overdue_since, overdue_cents, people_count, period_months, billing, start_date, price_cents,
               square_source_key, square_payment_id, last_synced_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(), personId, personId, kind, a.plan, ...fields, a.startDate, priceCents,
            website ? null : a.key, website ? a.squarePaymentId : null, now, now, now,
          ),
      )
      result.membershipsAdded++
    }
    if (website) result.websiteMemberships++
    else result.invoiceMemberships++
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO app_state (key, value, updated_at) VALUES ('square_sync_at', ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .bind(syncedAt ?? now, now),
  )
  await db.batch(statements)
  return result
}

/**
 * Everything "Sync from Square" does: reads all Square billing, then updates
 * subscriptions and invoice/website memberships. The stored sync time is when
 * Square was read, so a webhook event created before it is already reflected.
 */
async function fullSync(db: D1Database, startedAt: string): Promise<FullSyncResult> {
  const data = await loadMembershipSquareData()
  const subs = await syncSquareSubscriptions(db, data.subscriptions, data.today)
  const billed = await syncSquareBilledMemberships(db, computeMembershipStats(data).arrangements, data.customers, startedAt)
  return {
    subscriptions: subs.subscriptions,
    invoiceMemberships: billed.invoiceMemberships,
    websiteMemberships: billed.websiteMemberships,
    membershipsAdded: subs.membershipsAdded + billed.membershipsAdded,
    membershipsUpdated: subs.membershipsUpdated + billed.membershipsUpdated,
    peopleAdded: subs.peopleAdded + billed.peopleAdded,
    peopleLinked: subs.peopleLinked + billed.peopleLinked,
    skipped: billed.skipped,
  }
}

// Only one full sync at a time: two at once could both add the same new person.
// The lock is an app_state row holding when it expires (a sync takes seconds).
const LOCK_KEY = 'square_sync_lock'
const REQUESTED_KEY = 'square_sync_requested'
const LOCK_MS = 2 * 60 * 1000

async function claimLock(db: D1Database): Promise<string | null> {
  const now = new Date().toISOString()
  const expires = new Date(Date.now() + LOCK_MS).toISOString()
  const res = await db
    .prepare(
      `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at WHERE app_state.value < ?`,
    )
    .bind(LOCK_KEY, expires, now, now)
    .run()
  return res.meta.changes ? expires : null
}

async function setState(db: D1Database, key: string, value: string) {
  await db
    .prepare(
      `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(key, value, value)
    .run()
}

/**
 * Runs the full sync unless one is already running. With `queueIfBusy` (the
 * webhook), a busy sync is asked to run once more when it finishes, so changes
 * made after it read Square aren't missed; it returns 'queued'. Otherwise it
 * returns 'busy'.
 */
export async function runFullSquareSync(
  db: D1Database,
  opts: { queueIfBusy?: boolean } = {},
): Promise<FullSyncResult | 'busy' | 'queued'> {
  const lock = await claimLock(db)
  if (!lock) {
    if (!opts.queueIfBusy) return 'busy'
    await setState(db, REQUESTED_KEY, new Date().toISOString())
    return 'queued'
  }
  try {
    let result: FullSyncResult
    // Run again while someone asked for a sync after this one started reading Square (at most 3 passes).
    for (let pass = 0; ; pass++) {
      const startedAt = new Date().toISOString()
      result = await fullSync(db, startedAt)
      const requested = await db.prepare('SELECT value FROM app_state WHERE key = ?').bind(REQUESTED_KEY).first<{ value: string }>()
      if (!requested || requested.value < startedAt || pass >= 2) break
    }
    return result
  } finally {
    await db.prepare('DELETE FROM app_state WHERE key = ? AND value = ?').bind(LOCK_KEY, lock).run()
  }
}

/** When Square memberships were last copied in, for the page header. */
export async function lastSquareSync(db: D1Database): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM app_state WHERE key = 'square_sync_at'").first<{ value: string }>()
  return row?.value ?? null
}
