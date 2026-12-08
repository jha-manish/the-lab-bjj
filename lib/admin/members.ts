// Builds the staff member list: memberships read live from Square, joined to
// what only the site has (people, waivers, photos, emergency contacts, and who
// trains on memberships bought on the site). Everyone who trains (has a
// membership or a signed waiver) gets a row with their best membership.
// Kids show their parent's contact details.

import type { D1Database } from '@/lib/db'
import type { Arrangement } from '@/lib/admin/membership-stats'
import type { SquareCustomer } from '@/lib/admin/square-members'
import { namesAgree } from '@/lib/admin/waiver-import'

import { type Billing, type Member, type MemberStatus } from '@/lib/admin/member-types'

export { MEMBER_STATUSES, type Billing, type Member, type MemberStatus } from '@/lib/admin/member-types'

const STATUS_RANK: Record<MemberStatus, number> = {
  Active: 0,
  Paused: 1,
  Overdue: 2,
  Pending: 3,
  Expired: 4,
  Cancelled: 5,
  'No membership': 6,
}

interface PersonRow {
  id: string
  first_name: string
  last_name: string
  email: string | null
  phone: string | null
  date_of_birth: string | null
  guardian_id: string | null
  square_customer_id: string | null
  emergency_contact_name: string | null
  emergency_contact_phone: string | null
}

/** A membership sold on the site: who trains and who pays, which Square only knows as the payer. */
interface SiteMembershipRow {
  person_id: string
  payer_id: string
  square_subscription_id: string | null
  square_payment_id: string | null
}

interface WaiverRow {
  person_id: string
  signed_at: string
  source: string
}

/** One membership as the list shows it, worked out live from Square. */
interface MembershipView {
  plan: string
  kind: NonNullable<Member['kind']>
  status: MemberStatus
  startDate: string
  paidThrough?: string
  endDate?: string
  billing: Billing
  periodMonths: number
  nextBillingDate?: string
  pausedFrom?: string
  resumesOn?: string
  overdueSince?: string
  overdueCents?: number
  peopleCount: number
  payerId?: string
}

const BILLING: Record<Arrangement['billing'], Billing> = {
  'Square subscription': 'square_subscription',
  'Recurring invoice': 'recurring_invoice',
  'One-time invoice': 'invoice',
  'Website pre-paid': 'website',
  'Website one month': 'website',
}

function membershipView(a: Arrangement, today: string): MembershipView {
  const subscription = a.billing === 'Square subscription'
  const status: MemberStatus =
    a.status === 'active' ? 'Active' : a.status === 'paused' ? 'Paused' : a.status === 'overdue' ? 'Overdue' : subscription ? 'Cancelled' : 'Expired'
  return {
    plan: a.plan,
    // Monthly recurring invoices behave like subscriptions; anything paid once for a set period is pre-paid.
    kind: subscription || (a.billing === 'Recurring invoice' && !a.prepaid) ? 'subscription' : 'prepaid',
    status,
    startDate: a.startDate,
    paidThrough: a.coveredUntil,
    endDate: a.endedOn ?? (a.renews ? undefined : a.coveredUntil),
    billing: BILLING[a.billing],
    periodMonths: a.months,
    nextBillingDate: a.nextInvoiceDate,
    pausedFrom: a.pausedFrom && (!a.resumesOn || a.resumesOn > today) ? a.pausedFrom : undefined,
    resumesOn: a.resumesOn && a.resumesOn > today ? a.resumesOn : undefined,
    overdueSince: a.overdueSince,
    overdueCents: a.overdueCents || undefined,
    peopleCount: a.people,
  }
}

/** Paid up front for more than a month (3/6/12 months). */
export function isPrepaidPlan(m: Pick<MembershipView, 'kind' | 'periodMonths'>) {
  return m.kind === 'prepaid' && m.periodMonths > 1
}

function ageOn(dateOfBirth: string, today: string) {
  const [by, bm, bd] = dateOfBirth.split('-').map(Number)
  const [ty, tm, td] = today.split('-').map(Number)
  if (!by || !ty) return undefined
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0)
}

function fullName(p: Pick<PersonRow, 'first_name' | 'last_name'>) {
  return `${p.first_name} ${p.last_name}`.trim()
}

export function torontoToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date())
}

/**
 * The member list: memberships live from Square (`arrangements`), matched to
 * people on the site for their waiver, photo and emergency contact. A Square
 * customer is matched by a membership sold on the site (which also says which
 * child trains), then by Square customer id, then by email. Customers with no
 * match still show, with Square's name and contact details.
 */
export async function loadMembers(
  db: D1Database,
  arrangements: Arrangement[],
  customers: Map<string, SquareCustomer>,
  today = torontoToday(),
): Promise<Member[]> {
  const [people, siteMemberships, waivers, trials, photos] = await Promise.all([
    db
      .prepare(
        `SELECT id, first_name, last_name, email, phone, date_of_birth, guardian_id, square_customer_id,
                emergency_contact_name, emergency_contact_phone
         FROM people ORDER BY created_at`,
      )
      .all<PersonRow>(),
    db
      .prepare(
        `SELECT person_id, payer_id, square_subscription_id, square_payment_id FROM memberships
         WHERE square_subscription_id IS NOT NULL OR square_payment_id IS NOT NULL`,
      )
      .all<SiteMembershipRow>(),
    // Latest signature per person.
    db
      .prepare(
        `SELECT person_id, signed_at, source FROM waivers w
         WHERE signed_at = (SELECT max(signed_at) FROM waivers w2 WHERE w2.person_id = w.person_id)`,
      )
      .all<WaiverRow>(),
    db
      .prepare(`SELECT person_id, count(*) AS n FROM bookings WHERE is_trial = 1 AND status <> 'cancelled' GROUP BY person_id`)
      .all<{ person_id: string; n: number }>(),
    db.prepare('SELECT person_id, created_at FROM member_photos').all<{ person_id: string; created_at: string }>(),
  ])

  const peopleById = new Map(people.results.map((p) => [p.id, p]))
  const waiverByPerson = new Map(waivers.results.map((w) => [w.person_id, w]))
  const trialsByPerson = new Map(trials.results.map((t) => [t.person_id, Number(t.n)]))
  const photoByPerson = new Map(photos.results.map((p) => [p.person_id, p.created_at]))
  const siteBySubscription = new Map<string, SiteMembershipRow>()
  const siteByPayment = new Map<string, SiteMembershipRow>()
  for (const m of siteMemberships.results) {
    if (m.square_subscription_id) siteBySubscription.set(m.square_subscription_id, m)
    if (m.square_payment_id) siteByPayment.set(m.square_payment_id, m)
  }
  // Adults only: a child's record can carry a parent's email.
  const adultBySquareId = new Map<string, PersonRow>()
  const adultsByEmail = new Map<string, PersonRow[]>()
  for (const p of people.results) {
    if (p.guardian_id) continue
    if (p.square_customer_id && !adultBySquareId.has(p.square_customer_id)) adultBySquareId.set(p.square_customer_id, p)
    if (p.email) {
      const key = p.email.toLowerCase()
      adultsByEmail.set(key, [...(adultsByEmail.get(key) ?? []), p])
    }
  }

  /** Who trains on a Square membership: a person on the site, or else the Square customer. */
  function traineeOf(a: Arrangement): { personId: string; payerId?: string } | { customerId: string } | undefined {
    const site = (a.squareSubscriptionId && siteBySubscription.get(a.squareSubscriptionId)) || (a.squarePaymentId && siteByPayment.get(a.squarePaymentId))
    if (site && peopleById.has(site.person_id)) return { personId: site.person_id, payerId: site.payer_id }
    if (!a.customerId) return undefined
    const bySquareId = adultBySquareId.get(a.customerId)
    if (bySquareId) return { personId: bySquareId.id }
    const customer = customers.get(a.customerId)
    const candidates = customer?.email ? (adultsByEmail.get(customer.email.toLowerCase()) ?? []) : []
    const name = customer?.name ?? a.name
    const byEmail = candidates.find((p) => namesAgree(name, p)) ?? candidates[0]
    if (byEmail) return { personId: byEmail.id }
    return { customerId: a.customerId }
  }

  const byPerson = new Map<string, MembershipView[]>()
  const byCustomer = new Map<string, MembershipView[]>()
  for (const a of arrangements) {
    const who = traineeOf(a)
    if (!who) continue
    const view = membershipView(a, today)
    if ('personId' in who) {
      view.payerId = who.payerId
      byPerson.set(who.personId, [...(byPerson.get(who.personId) ?? []), view])
    } else {
      byCustomer.set(who.customerId, [...(byCustomer.get(who.customerId) ?? []), view])
    }
  }

  const rank = (list: MembershipView[]) =>
    list.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.startDate.localeCompare(a.startDate))

  function membershipFields(own: MembershipView[]) {
    const [primary, ...others] = rank(own)
    const fields = {
      status: primary?.status ?? ('No membership' as const),
      plan: primary?.plan,
      kind: primary?.kind,
      startDate: primary?.startDate,
      paidThrough: primary?.paidThrough,
      endDate: primary?.endDate,
      billing: primary?.billing,
      periodMonths: primary?.periodMonths,
      nextBillingDate: primary?.nextBillingDate,
      pausedFrom: primary?.pausedFrom,
      resumesOn: primary?.resumesOn,
      overdueSince: primary?.overdueSince,
      overdueCents: primary?.overdueCents,
      peopleCount: primary?.peopleCount ?? 1,
      otherMemberships: others.map((m) => ({
        plan: m.plan,
        status: m.status,
        prepaid: isPrepaidPlan(m),
        peopleCount: m.peopleCount,
        paidThrough: m.paidThrough,
      })),
    }
    return { primary, fields }
  }

  const members: Member[] = []
  for (const person of people.results) {
    const own = byPerson.get(person.id) ?? []
    const waiver = waiverByPerson.get(person.id)
    // Parents who only pay (no membership or waiver of their own) aren't members.
    if (own.length === 0 && !waiver) continue

    const { primary, fields } = membershipFields(own)
    const guardian = person.guardian_id ? peopleById.get(person.guardian_id) : undefined
    const payer = primary?.payerId && primary.payerId !== person.id ? peopleById.get(primary.payerId) : undefined

    members.push({
      key: person.id,
      name: fullName(person) || person.email || 'Unnamed',
      email: person.email ?? guardian?.email ?? undefined,
      phone: person.phone ?? guardian?.phone ?? undefined,
      guardianName: guardian ? fullName(guardian) : undefined,
      age: person.date_of_birth ? ageOn(person.date_of_birth, today) : undefined,
      ...fields,
      payerName: payer ? fullName(payer) : undefined,
      waiverSignedAt: waiver?.signed_at,
      waiverSource: waiver?.source,
      emergencyContact: person.emergency_contact_name ?? undefined,
      emergencyPhone: person.emergency_contact_phone ?? undefined,
      trialBookings: trialsByPerson.get(person.id) ?? 0,
      squareCustomerId: person.square_customer_id ?? guardian?.square_customer_id ?? undefined,
      photoTakenAt: photoByPerson.get(person.id),
    })
  }

  // Square customers with no one on the site yet (e.g. joined at the front desk and never signed the waiver online).
  for (const [customerId, own] of byCustomer) {
    const customer = customers.get(customerId)
    const { fields } = membershipFields(own)
    members.push({
      key: `square:${customerId}`,
      name: customer?.name || customer?.email || 'Unknown Square customer',
      email: customer?.email,
      phone: customer?.phone,
      ...fields,
      trialBookings: 0,
      squareCustomerId: customerId,
    })
  }

  return members.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.name.localeCompare(b.name))
}

/** Whether any waivers from the old Google Form have been imported, for the page's setup banner. */
export async function hasImportedFormWaivers(db: D1Database): Promise<boolean> {
  const row = await db.prepare("SELECT 1 AS found FROM waivers WHERE source = 'google_form_import' LIMIT 1").first<{ found: number }>()
  return Boolean(row)
}
