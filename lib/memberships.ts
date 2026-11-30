// Records memberships sold on the site in D1. Square still does the billing;
// these rows are our copy, linked to the person training and the payer.

// Type-only import: SubscriptionSignup (a client component) imports isYouthPlanName from here.
import type { D1Database } from '@/lib/db'

export type MembershipStatus = 'active' | 'paused' | 'pending' | 'cancelled' | 'expired'

/** Youth plans are for kids, so the parent signs the waiver on the child's behalf. */
export function isYouthPlanName(name: string) {
  return /\b(youth|kids?|junior|children)\b/i.test(name)
}

/** Maps a Square subscription status onto ours. */
export function membershipStatusFromSquare(status: string | undefined): MembershipStatus {
  switch (status) {
    case 'ACTIVE':
      return 'active'
    case 'PAUSED':
      return 'paused'
    case 'CANCELED':
      return 'cancelled'
    case 'DEACTIVATED':
      return 'expired'
    default:
      return 'pending'
  }
}

export function torontoDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(d)
}

export async function recordSubscriptionMembership(
  db: D1Database,
  input: {
    personId: string
    payerId: string
    planName: string
    squareSubscriptionId: string
    squarePlanVariationId: string
    squareStatus?: string
    startDate?: string
    priceCents?: number
    currency?: string
  },
): Promise<string> {
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  await db
    .prepare(
      `INSERT INTO memberships (id, person_id, payer_id, kind, plan_name, status, start_date, price_cents, currency,
         square_subscription_id, square_plan_variation_id, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id, input.personId, input.payerId, input.planName, membershipStatusFromSquare(input.squareStatus),
      input.startDate ?? torontoDate(), input.priceCents ?? null, input.currency ?? 'CAD',
      input.squareSubscriptionId, input.squarePlanVariationId, now, now, now,
    )
    .run()
  return id
}
