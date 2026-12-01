// Copies Square subscriptions into D1 so the member list (which reads only D1)
// includes everyone billed through Square, with up-to-date status.
//
// - Known subscriptions (matched by square_subscription_id) get their status,
//   plan, dates and paid-through date refreshed. Who trains/pays is kept, so a
//   kid's membership signed up on the site stays on the kid.
// - New subscriptions are attached to the person with that Square customer id,
//   else an adult with the same email, else a new person made from the Square
//   customer. Existing contact details are only filled in, never overwritten.
//
// Nothing is deleted, and nothing is written back to Square.

import type { D1Database, D1PreparedStatement } from '@/lib/db'
import { membershipStatusFromSquare } from '@/lib/memberships'
import type { SquareMembersData } from '@/lib/admin/square-members'
import { namesAgree } from '@/lib/admin/waiver-import'

export interface SyncResult {
  subscriptions: number
  membershipsAdded: number
  membershipsUpdated: number
  peopleAdded: number
  peopleLinked: number
}

function splitCustomerName(name: string | undefined, email: string | undefined) {
  const clean = name?.trim().replace(/\s+/g, ' ')
  if (clean) {
    const [first, ...rest] = clean.split(' ')
    return { firstName: first, lastName: rest.join(' ') }
  }
  return { firstName: email?.split('@')[0] ?? 'Unknown', lastName: '' }
}

export async function syncSquareSubscriptions(db: D1Database, square: SquareMembersData): Promise<SyncResult> {
  const now = new Date().toISOString()
  const [people, memberships] = await Promise.all([
    db
      .prepare('SELECT id, first_name, last_name, email, guardian_id, square_customer_id FROM people ORDER BY created_at')
      .all<{
        id: string
        first_name: string
        last_name: string
        email: string | null
        guardian_id: string | null
        square_customer_id: string | null
      }>(),
    db
      .prepare('SELECT id, square_subscription_id FROM memberships WHERE square_subscription_id IS NOT NULL')
      .all<{ id: string; square_subscription_id: string }>(),
  ])

  const personBySquareId = new Map<string, string>()
  // Several people can share an email (e.g. a parent who filled the waiver form in for a child).
  const unlinkedAdultsByEmail = new Map<string, { id: string; first_name: string; last_name: string }[]>()
  for (const p of people.results) {
    if (p.square_customer_id) personBySquareId.set(p.square_customer_id, p.id)
    else if (p.email && !p.guardian_id) {
      const key = p.email.toLowerCase()
      unlinkedAdultsByEmail.set(key, [...(unlinkedAdultsByEmail.get(key) ?? []), p])
    }
  }
  const membershipBySubscription = new Map(memberships.results.map((m) => [m.square_subscription_id, m.id]))

  const result: SyncResult = { subscriptions: square.subscriptions.length, membershipsAdded: 0, membershipsUpdated: 0, peopleAdded: 0, peopleLinked: 0 }
  const statements: D1PreparedStatement[] = []

  for (const sub of square.subscriptions) {
    const status = membershipStatusFromSquare(sub.status)
    const existingId = membershipBySubscription.get(sub.id)

    if (existingId) {
      statements.push(
        db
          .prepare(
            `UPDATE memberships SET plan_name = ?, status = ?, start_date = COALESCE(?, start_date),
               paid_through_date = ?, end_date = ?, last_synced_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .bind(sub.planName, status, sub.startDate ?? null, sub.chargedThroughDate ?? null, sub.canceledDate ?? null, now, now, existingId),
      )
      result.membershipsUpdated++
      continue
    }

    const customer = square.customers.get(sub.customerId)
    let personId = personBySquareId.get(sub.customerId)

    if (!personId) {
      const email = customer?.email?.toLowerCase()
      const candidates = email ? (unlinkedAdultsByEmail.get(email) ?? []) : []
      const byEmail = (customer?.name && candidates.find((p) => namesAgree(customer.name!, p))) || candidates[0]
      if (byEmail) {
        personId = byEmail.id
        unlinkedAdultsByEmail.set(email!, candidates.filter((p) => p !== byEmail))
        statements.push(
          db
            .prepare('UPDATE people SET square_customer_id = ?, phone = COALESCE(phone, ?), updated_at = ? WHERE id = ?')
            .bind(sub.customerId, customer?.phone ?? null, now, personId),
        )
        result.peopleLinked++
      } else {
        personId = crypto.randomUUID()
        const { firstName, lastName } = splitCustomerName(customer?.name, customer?.email)
        statements.push(
          db
            .prepare(
              `INSERT INTO people (id, first_name, last_name, email, phone, square_customer_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(personId, firstName, lastName, customer?.email ?? null, customer?.phone ?? null, sub.customerId, now, now),
        )
        result.peopleAdded++
      }
      personBySquareId.set(sub.customerId, personId)
    }

    statements.push(
      db
        .prepare(
          `INSERT INTO memberships (id, person_id, payer_id, kind, plan_name, status, start_date, end_date, paid_through_date,
             square_subscription_id, last_synced_at, created_at, updated_at)
           VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(), personId, personId, sub.planName, status, sub.startDate ?? null, sub.canceledDate ?? null,
          sub.chargedThroughDate ?? null, sub.id, now, now, now,
        ),
    )
    membershipBySubscription.set(sub.id, 'pending-insert')
    result.membershipsAdded++
  }

  if (statements.length > 0) await db.batch(statements)
  return result
}

/** When Square subscriptions were last copied in, for the page header. */
export async function lastSquareSync(db: D1Database): Promise<string | null> {
  const row = await db
    .prepare("SELECT max(last_synced_at) AS at FROM memberships WHERE kind = 'subscription'")
    .first<{ at: string | null }>()
  return row?.at ?? null
}
