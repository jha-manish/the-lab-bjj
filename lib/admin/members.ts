// Builds the staff member list from the `thelab` D1 database: everyone who
// trains (has a membership or a signed waiver), their best membership, latest
// waiver and emergency contact. Kids show their parent's contact details.

import type { D1Database } from '@/lib/db'

export type MemberStatus = 'Active' | 'Paused' | 'Pending' | 'Expired' | 'Cancelled' | 'No membership'

export interface Member {
  key: string
  name: string
  email?: string
  phone?: string
  /** Set for kids: the parent/guardian whose contact details are shown. */
  guardianName?: string
  age?: number
  status: MemberStatus
  plan?: string
  kind?: 'subscription' | 'prepaid' | 'drop_in' | 'comp'
  startDate?: string
  /** Subscriptions: Square's paid-through date. Pre-paid: the last day covered. */
  paidThrough?: string
  /** Cancellation date (subscriptions) or end date (pre-paid). */
  endDate?: string
  /** Set when someone else pays (e.g. a parent). */
  payerName?: string
  otherMemberships: { plan: string; status: MemberStatus }[]
  waiverSignedAt?: string
  waiverSource?: string
  emergencyContact?: string
  emergencyPhone?: string
  trialBookings: number
  squareCustomerId?: string
  /** When the member photo was taken; unset when there's no photo. */
  photoTakenAt?: string
}

export const MEMBER_STATUSES: MemberStatus[] = ['Active', 'Paused', 'Pending', 'Expired', 'Cancelled', 'No membership']

const STATUS_RANK: Record<MemberStatus, number> = {
  Active: 0,
  Paused: 1,
  Pending: 2,
  Expired: 3,
  Cancelled: 4,
  'No membership': 5,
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

interface MembershipRow {
  person_id: string
  payer_id: string
  kind: Member['kind']
  plan_name: string
  status: 'active' | 'paused' | 'pending' | 'cancelled' | 'expired'
  start_date: string | null
  end_date: string | null
  paid_through_date: string | null
  updated_at: string
}

interface WaiverRow {
  person_id: string
  signed_at: string
  source: string
}

/** Pre-paid memberships aren't updated by Square, so expire them by date here. */
export function effectiveStatus(m: Pick<MembershipRow, 'kind' | 'status' | 'end_date'>, today: string): MemberStatus {
  if (m.status === 'active' && m.kind !== 'subscription' && m.end_date && m.end_date < today) return 'Expired'
  switch (m.status) {
    case 'active':
      return 'Active'
    case 'paused':
      return 'Paused'
    case 'pending':
      return 'Pending'
    case 'expired':
      return 'Expired'
    default:
      return 'Cancelled'
  }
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

export async function loadMembers(db: D1Database, today = torontoToday()): Promise<Member[]> {
  const [people, memberships, waivers, trials, photos] = await Promise.all([
    db
      .prepare(
        `SELECT id, first_name, last_name, email, phone, date_of_birth, guardian_id, square_customer_id,
                emergency_contact_name, emergency_contact_phone
         FROM people`,
      )
      .all<PersonRow>(),
    db
      .prepare(
        `SELECT person_id, payer_id, kind, plan_name, status, start_date, end_date, paid_through_date, updated_at
         FROM memberships`,
      )
      .all<MembershipRow>(),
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
  const membershipsByPerson = new Map<string, MembershipRow[]>()
  for (const m of memberships.results) {
    const list = membershipsByPerson.get(m.person_id) ?? []
    list.push(m)
    membershipsByPerson.set(m.person_id, list)
  }

  const members: Member[] = []
  for (const person of people.results) {
    const own = membershipsByPerson.get(person.id) ?? []
    const waiver = waiverByPerson.get(person.id)
    // Parents who only pay (no membership or waiver of their own) aren't members.
    if (own.length === 0 && !waiver) continue

    const ranked = own
      .map((m) => ({ row: m, status: effectiveStatus(m, today) }))
      .sort(
        (a, b) =>
          STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
          (b.row.start_date ?? '').localeCompare(a.row.start_date ?? '') ||
          b.row.updated_at.localeCompare(a.row.updated_at),
      )
    const primary = ranked[0]
    const guardian = person.guardian_id ? peopleById.get(person.guardian_id) : undefined
    const payer = primary && primary.row.payer_id !== person.id ? peopleById.get(primary.row.payer_id) : undefined

    members.push({
      key: person.id,
      name: fullName(person) || person.email || 'Unnamed',
      email: person.email ?? guardian?.email ?? undefined,
      phone: person.phone ?? guardian?.phone ?? undefined,
      guardianName: guardian ? fullName(guardian) : undefined,
      age: person.date_of_birth ? ageOn(person.date_of_birth, today) : undefined,
      status: primary?.status ?? 'No membership',
      plan: primary?.row.plan_name,
      kind: primary?.row.kind,
      startDate: primary?.row.start_date ?? undefined,
      paidThrough: primary?.row.paid_through_date ?? undefined,
      endDate: primary?.row.end_date ?? undefined,
      payerName: payer ? fullName(payer) : undefined,
      otherMemberships: ranked.slice(1).map((m) => ({ plan: m.row.plan_name, status: m.status })),
      waiverSignedAt: waiver?.signed_at,
      waiverSource: waiver?.source,
      emergencyContact: person.emergency_contact_name ?? undefined,
      emergencyPhone: person.emergency_contact_phone ?? undefined,
      trialBookings: trialsByPerson.get(person.id) ?? 0,
      squareCustomerId: person.square_customer_id ?? guardian?.square_customer_id ?? undefined,
      photoTakenAt: photoByPerson.get(person.id),
    })
  }

  return members.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.name.localeCompare(b.name))
}

/** Whether any waivers from the old Google Form have been imported, for the page's setup banner. */
export async function hasImportedFormWaivers(db: D1Database): Promise<boolean> {
  const row = await db.prepare("SELECT 1 AS found FROM waivers WHERE source = 'google_form_import' LIMIT 1").first<{ found: number }>()
  return Boolean(row)
}
