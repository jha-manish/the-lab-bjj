// Joins Square subscribers with Google Form (waiver/membership) submissions
// into one member list. People are matched by email first, then by phone.

import type { FormResponse } from './form-responses'
import type { SquareCustomer, SquareMembersData, SquareSubscription } from './square-members'

export type MembershipStatus = 'Active' | 'Paused' | 'Pending' | 'Cancelled' | 'No subscription'

export interface Member {
  key: string
  name: string
  email?: string
  phone?: string
  status: MembershipStatus
  plan?: string
  startDate?: string
  /** Date the current paid period runs to (Square's charged_through_date). */
  paidThrough?: string
  canceledDate?: string
  otherSubscriptions: { planName: string; status: MembershipStatus }[]
  waiverSignedAt?: string
  emergencyContact?: string
  emergencyPhone?: string
  squareCustomerId?: string
}

const STATUS_RANK: Record<MembershipStatus, number> = {
  Active: 0,
  Paused: 1,
  Pending: 2,
  Cancelled: 3,
  'No subscription': 4,
}

export function toMembershipStatus(squareStatus: string): MembershipStatus {
  switch (squareStatus) {
    case 'ACTIVE':
      return 'Active'
    case 'PAUSED':
      return 'Paused'
    case 'PENDING':
      return 'Pending'
    default:
      return 'Cancelled'
  }
}

export function normalizeEmail(email?: string): string | undefined {
  const e = email?.trim().toLowerCase()
  return e && e.includes('@') ? e : undefined
}

/** Last 10 digits, so "+1 (226) 555-0100" and "2265550100" match. */
export function normalizePhone(phone?: string): string | undefined {
  const digits = phone?.replace(/\D/g, '') ?? ''
  return digits.length >= 10 ? digits.slice(-10) : undefined
}

function compareSubscriptions(a: SquareSubscription, b: SquareSubscription) {
  const rank = STATUS_RANK[toMembershipStatus(a.status)] - STATUS_RANK[toMembershipStatus(b.status)]
  if (rank !== 0) return rank
  return (b.startDate ?? '').localeCompare(a.startDate ?? '')
}

export function buildMemberList(square: SquareMembersData | undefined, formResponses: FormResponse[] | undefined): Member[] {
  // Latest submission per person wins (the sheet is in submission order).
  const byEmail = new Map<string, FormResponse>()
  const byPhone = new Map<string, FormResponse>()
  for (const r of formResponses ?? []) {
    const e = normalizeEmail(r.email)
    const p = normalizePhone(r.phone)
    if (e) byEmail.set(e, r)
    if (p) byPhone.set(p, r)
  }

  const usedResponses = new Set<FormResponse>()
  const members: Member[] = []

  const subsByCustomer = new Map<string, SquareSubscription[]>()
  for (const sub of square?.subscriptions ?? []) {
    const list = subsByCustomer.get(sub.customerId) ?? []
    list.push(sub)
    subsByCustomer.set(sub.customerId, list)
  }

  for (const [customerId, subs] of subsByCustomer) {
    const customer: SquareCustomer | undefined = square?.customers.get(customerId)
    const sorted = [...subs].sort(compareSubscriptions)
    const primary = sorted[0]
    const email = normalizeEmail(customer?.email)
    const phone = normalizePhone(customer?.phone)
    const form = (email && byEmail.get(email)) || (phone && byPhone.get(phone)) || undefined
    if (form) usedResponses.add(form)

    members.push({
      key: `sq:${customerId}`,
      name: customer?.name || form?.name || customer?.email || 'Unnamed customer',
      email: customer?.email ?? form?.email,
      phone: customer?.phone ?? form?.phone,
      status: toMembershipStatus(primary.status),
      plan: primary.planName,
      startDate: primary.startDate,
      paidThrough: primary.chargedThroughDate,
      canceledDate: primary.canceledDate,
      otherSubscriptions: sorted.slice(1).map((s) => ({ planName: s.planName, status: toMembershipStatus(s.status) })),
      waiverSignedAt: form?.submittedAt,
      emergencyContact: form?.emergencyContact,
      emergencyPhone: form?.emergencyPhone,
      squareCustomerId: customerId,
    })
  }

  // Form submissions with no Square subscription (trial students, drop-ins, cash/pre-paid members).
  const seen = new Set<string>()
  for (const r of [...(formResponses ?? [])].reverse()) {
    if (usedResponses.has(r)) continue
    const id = normalizeEmail(r.email) ?? normalizePhone(r.phone) ?? r.name?.toLowerCase()
    if (!id || seen.has(id)) continue
    // Skip older duplicates of someone already matched to Square.
    const email = normalizeEmail(r.email)
    const phone = normalizePhone(r.phone)
    const latestForEmail = email ? byEmail.get(email) : undefined
    const latestForPhone = phone ? byPhone.get(phone) : undefined
    if ((latestForEmail && usedResponses.has(latestForEmail)) || (latestForPhone && usedResponses.has(latestForPhone))) continue
    seen.add(id)

    members.push({
      key: `form:${id}`,
      name: r.name || r.email || 'Unnamed',
      email: r.email,
      phone: r.phone,
      status: 'No subscription',
      otherSubscriptions: [],
      waiverSignedAt: r.submittedAt,
      emergencyContact: r.emergencyContact,
      emergencyPhone: r.emergencyPhone,
    })
  }

  return members.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.name.localeCompare(b.name))
}
