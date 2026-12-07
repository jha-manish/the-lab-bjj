// Records memberships sold on the site in D1. Square still does the billing;
// these rows are our copy, linked to the person training and the payer.

// Type-only import: SubscriptionSignup (a client component) imports isYouthPlanName from here.
import type { D1Database } from '@/lib/db'

export type MembershipStatus = 'active' | 'paused' | 'pending' | 'cancelled' | 'expired'

/** Youth plans are for kids, so the parent signs the waiver on the child's behalf. */
export function isYouthPlanName(name: string) {
  return /\b(youth|kids?|junior|children)\b/i.test(name)
}

/** Groups plan names from invoices, subscriptions and the website into one label. */
export function planCategory(name: string) {
  const n = name.toLowerCase()
  if (/youth|kid|junior|child/.test(n)) return 'Youth / Kids'
  if (/laurier/.test(n)) return 'Laurier Grappling Club'
  if (/student/.test(n)) return 'Student'
  if (/women/.test(n)) return "Women's Only"
  if (/first responder|police|firefight|paramedic/.test(n)) return 'First Responders'
  if (/legacy/.test(n)) return 'Legacy'
  if (/family/.test(n)) return 'Family'
  if (/fitness|24 ?hr/.test(n)) return 'Fitness'
  if (/discounted/.test(n)) return 'Discounted'
  if (/adult|unlimited|bjj|jiu|member/.test(n)) return 'Adult'
  return 'Other'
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
  // A Square webhook can arrive before this runs and insert the row from Square's
  // data (attached to the payer). The site knows who actually trains, so it wins
  // on person/payer/price; status and dates from Square are kept (they're as new or newer).
  const row = await db
    .prepare(
      `INSERT INTO memberships (id, person_id, payer_id, kind, plan_name, status, start_date, price_cents, currency,
         square_subscription_id, square_plan_variation_id, billing, period_months, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, ?, ?, ?, 'square_subscription', 1, ?, ?, ?)
       ON CONFLICT (square_subscription_id) DO UPDATE SET
         person_id = excluded.person_id,
         payer_id = excluded.payer_id,
         price_cents = COALESCE(excluded.price_cents, memberships.price_cents),
         currency = excluded.currency,
         square_plan_variation_id = excluded.square_plan_variation_id,
         updated_at = excluded.updated_at
       RETURNING id`,
    )
    .bind(
      id, input.personId, input.payerId, input.planName, membershipStatusFromSquare(input.squareStatus),
      input.startDate ?? torontoDate(), input.priceCents ?? null, input.currency ?? 'CAD',
      input.squareSubscriptionId, input.squarePlanVariationId, now, now, now,
    )
    .first<{ id: string }>()
  return row?.id ?? id
}

/** Adds a pre-paid duration to a 'YYYY-MM-DD' date. The membership runs through the day before. */
export function prepaidEndDate(startDate: string, duration: { quantity: number; unit: 'day' | 'week' | 'month' | 'year' }) {
  const [y, m, d] = startDate.split('-').map(Number)
  const end = new Date(Date.UTC(y, m - 1, d, 12))
  if (duration.unit === 'day') end.setUTCDate(end.getUTCDate() + duration.quantity)
  if (duration.unit === 'week') end.setUTCDate(end.getUTCDate() + duration.quantity * 7)
  if (duration.unit === 'month' || duration.unit === 'year') {
    const months = duration.unit === 'year' ? duration.quantity * 12 : duration.quantity
    const target = new Date(Date.UTC(y, m - 1 + months, 1, 12))
    // Clamp to the last day of the target month (Jan 31 + 1 month → Feb 28/29).
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate()
    end.setTime(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, lastDay), 12))
  }
  end.setUTCDate(end.getUTCDate() - 1)
  return end.toISOString().slice(0, 10)
}

function durationInMonths(d: { quantity: number; unit: 'day' | 'week' | 'month' | 'year' }) {
  if (d.unit === 'year') return d.quantity * 12
  if (d.unit === 'month') return d.quantity
  return null
}

export async function recordPrepaidMembership(
  db: D1Database,
  input: {
    personId: string
    payerId: string
    planName: string
    squarePaymentId: string
    duration: { quantity: number; unit: 'day' | 'week' | 'month' | 'year' }
    priceCents: number
    currency?: string
    startDate?: string
  },
): Promise<string> {
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  const startDate = input.startDate ?? torontoDate()
  const endDate = prepaidEndDate(startDate, input.duration)
  await db
    .prepare(
      `INSERT INTO memberships (id, person_id, payer_id, kind, plan_name, status, start_date, end_date, paid_through_date,
         price_cents, currency, square_payment_id, billing, period_months, last_synced_at, created_at, updated_at)
       VALUES (?, ?, ?, 'prepaid', ?, 'active', ?, ?, ?, ?, ?, ?, 'website', ?, ?, ?, ?)`,
    )
    .bind(
      id, input.personId, input.payerId, input.planName, startDate, endDate, endDate,
      input.priceCents, input.currency ?? 'CAD', input.squarePaymentId, durationInMonths(input.duration), now, now, now,
    )
    .run()
  return id
}
