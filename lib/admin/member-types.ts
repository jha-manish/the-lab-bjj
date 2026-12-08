// Member list types, shared by the server loader (lib/admin/members.ts) and the
// browser table (components/admin/MembersTable.tsx). No server imports here.

export type MemberStatus = 'Active' | 'Paused' | 'Overdue' | 'Pending' | 'Expired' | 'Cancelled' | 'No membership'

export type Billing = 'square_subscription' | 'recurring_invoice' | 'invoice' | 'website'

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
  /** How Square bills it. */
  billing?: Billing
  /** Months each payment covers: 1 = monthly, 3/6/12 = pre-paid. */
  periodMonths?: number
  /** When Square will next bill; unset when nothing is scheduled. */
  nextBillingDate?: string
  pausedFrom?: string
  resumesOn?: string
  overdueSince?: string
  overdueCents?: number
  /** People on this membership (e.g. one invoice for two kids). */
  peopleCount: number
  /** Set when someone else pays (e.g. a parent). */
  payerName?: string
  otherMemberships: { plan: string; status: MemberStatus; prepaid: boolean; peopleCount: number; paidThrough?: string }[]
  waiverSignedAt?: string
  waiverSource?: string
  emergencyContact?: string
  emergencyPhone?: string
  trialBookings: number
  squareCustomerId?: string
  /** When the member photo was taken; unset when there's no photo. */
  photoTakenAt?: string
}

export const MEMBER_STATUSES: MemberStatus[] = ['Active', 'Paused', 'Overdue', 'Pending', 'Expired', 'Cancelled', 'No membership']
