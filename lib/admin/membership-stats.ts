// Membership numbers for the staff dashboard, read live from Square.
//
// Memberships are billed four ways, and all of them live in Square (the D1
// copy only has what was synced or sold on the new site):
//   1. Square subscriptions (sold on the site): status comes from Square.
//   2. Recurring invoices set up in the Square dashboard (numbers like 000772-R-0009).
//   3. Invoices with an "N Month Pre-Paid membership" discount: pre-paid.
//   4. Website card payments with the note "Pre-paid membership: …" or
//      "Monthly membership: …"; the pre-paid length is worked out from the price.
//
// Each line of an invoice is a "seat" (Adult + Student on one invoice = two
// people). A seat covers 1 month from its due date, or N months when it's pre-paid.
// A billing arrangement (a subscription, an invoice series, or a one-off
// purchase) is active while today is covered, or while Square still has an
// invoice scheduled for it.

import {
  fetchCatalogDiscounts,
  fetchCatalogItems,
  getUtcRangeForEasternDate,
  isWebsiteMembershipItem,
  LOCATION_ID,
  parsePrepaidMembershipDiscountName,
  squareFetch,
} from '@/lib/square'
import { fetchCustomers, fetchSquareMembers, type SquareCustomer, type SquareMembersData } from '@/lib/admin/square-members'
import { torontoDate } from '@/lib/memberships'

export const STATS_SINCE = '2026-09-01'
/** Pre-paid plans bought this long before STATS_SINCE can still be running, so they're looked up too. */
const PREPAID_LOOKBACK_MONTHS = 12

type Raw = Record<string, unknown>

// ── Normalised Square data (what computeMembershipStats needs) ──

export interface InvoiceLine {
  name: string
  quantity: number
  /** Names of discounts applied to this line. */
  discounts: string[]
}

export interface StatsInvoice {
  id: string
  number: string
  status: string // PAID, UNPAID, SCHEDULED, REFUNDED, CANCELED, PARTIALLY_PAID, …
  dueDate: string
  customerId?: string
  customerName?: string
  subscriptionId?: string
  amountCents: number
  paidCents: number
  lines: InvoiceLine[]
}

export interface StatsWebPayment {
  id: string
  date: string // Toronto date
  amountCents: number
  refundedCents: number
  note: string
  customerId?: string
}

export interface WebsitePlanPrice {
  name: string // website name, e.g. "Student Rate"
  monthlyCents: number
}

export interface PrepaidOption {
  months: number
  percentOff: number
}

export interface MembershipSquareData {
  today: string
  invoices: StatsInvoice[]
  webPayments: StatsWebPayment[]
  subscriptions: SquareMembersData
  customers: Map<string, SquareCustomer>
  websitePlans: WebsitePlanPrice[]
  prepaidOptions: PrepaidOption[]
}

// ── Results ──

export type Billing = 'Square subscription' | 'Recurring invoice' | 'One-time invoice' | 'Website pre-paid' | 'Website one month'

export interface Arrangement {
  key: string
  customerId?: string
  name: string
  plan: string
  category: string
  people: number
  billing: Billing
  prepaid: boolean
  months: number
  /**
   * When it started. For a recurring invoice series that began before the window,
   * worked out from the invoice number (…-R-0009 is the 9th bill), so it's approximate.
   */
  startDate: string
  startEstimated?: boolean
  squareSubscriptionId?: string
  squarePaymentId?: string
  /** Subscriptions with a scheduled or current pause. */
  pausedFrom?: string
  resumesOn?: string
  /** Last day covered by what's been paid. */
  coveredUntil?: string
  nextInvoiceDate?: string
  overdueCents: number
  overdueSince?: string
  paidCents: number
  /** The latest payment: its period start and amount (for pre-paid, when the current plan was bought). */
  lastPaidOn?: string
  lastPaidCents?: number
  /** True if it started on or after STATS_SINCE (not an older member carried over). */
  isNew: boolean
  status: 'active' | 'paused' | 'overdue' | 'ended'
  /** Square will bill it again (an invoice is scheduled, or it's a live subscription). */
  renews: boolean
  endedOn?: string
  /** Ended, but the same person carried on with another plan of the same type (e.g. one month on the site, then a subscription). */
  switched?: boolean
}

export interface MonthRow {
  month: string // 'YYYY-MM'
  newPeople: number
  endedPeople: number
  prepaidSales: number
  prepaidCents: number
  revenueCents: number
}

export interface MembershipStats {
  since: string
  today: string
  activePeople: number
  activeAccounts: number
  prepaidPeople: number
  recurringPeople: number
  pausedPeople: number
  overduePeople: number
  overdueCents: number
  revenueCents: number
  prepaidSalesCents: number
  byCategory: { category: string; recurring: number; prepaid: number; total: number }[]
  byBilling: { billing: Billing; people: number }[]
  months: MonthRow[]
  /** Pre-paid plans running now, then ones that expired since STATS_SINCE. */
  prepaid: Arrangement[]
  overdue: Arrangement[]
  ended: Arrangement[]
  /** Paid time runs out within 30 days and nothing is set to renew it. */
  endingSoon: Arrangement[]
  arrangements: Arrangement[]
}

// ── Helpers ──

export function addMonths(date: string, months: number) {
  const [y, m, d] = date.split('-').map(Number)
  const target = new Date(Date.UTC(y, m - 1 + months, 1, 12))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate()
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, lastDay), 12)).toISOString().slice(0, 10)
}

function addDays(date: string, days: number) {
  const t = new Date(`${date}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + days)
  return t.toISOString().slice(0, 10)
}

/** Last day covered by `months` starting on `start`. */
export function coverageEnd(start: string, months: number) {
  return addDays(addMonths(start, months), -1)
}

export function isMembershipLine(name: string) {
  return /member|laurier|jiu|bjj/i.test(name) && !/\btest\b/i.test(name)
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

/** "000772-R-0009" → series "000772", index 9. */
export function invoiceSeries(number: string) {
  const m = number.match(/^(.+)-R-(\d+)$/)
  return m ? { series: m[1], index: parseInt(m[2], 10) } : undefined
}

/** Works out how many months a website pre-paid payment bought, from its price. */
export function inferPrepaidMonths(amountCents: number, planName: string, plans: WebsitePlanPrice[], options: PrepaidOption[]) {
  const candidates = plans.filter((p) => p.name.toLowerCase() === planName.toLowerCase())
  const pool = candidates.length > 0 ? candidates : plans
  let best: { months: number; error: number } | undefined
  for (const plan of pool) {
    for (const option of options) {
      const expected = plan.monthlyCents * option.months * (1 - option.percentOff / 100)
      const error = Math.abs(expected - amountCents) / amountCents
      if (!best || error < best.error) best = { months: option.months, error }
    }
  }
  if (best && best.error < 0.02) return best.months
  // Unknown price (e.g. it changed since): estimate from the closest plan's monthly price.
  const plan = candidates[0]
  return plan ? Math.max(1, Math.round(amountCents / plan.monthlyCents)) : 1
}

function seatsForLines(lines: InvoiceLine[]) {
  return lines
    .filter((l) => isMembershipLine(l.name))
    .map((l) => {
      const prepaid = l.discounts.map(parsePrepaidMembershipDiscountName).find(Boolean)
      const months = prepaid ? (prepaid.unit === 'year' ? prepaid.quantity * 12 : prepaid.unit === 'month' ? prepaid.quantity : 1) : 1
      // "Student x3" with a 3-month pre-paid discount is one person for 3 months.
      // The same discount on a quantity-1 line billed monthly is just a discount.
      if (months > 1 && l.quantity >= months && l.quantity % months === 0) {
        return { name: l.name, people: l.quantity / months, months, prepaid: true }
      }
      return { name: l.name, people: Math.max(1, Math.round(l.quantity)), months: 1, prepaid: false }
    })
}

interface Seat {
  groupKey: string
  billing: Billing
  customerId?: string
  name: string
  plan: string
  people: number
  months: number
  prepaid: boolean
  start: string
  paid: boolean
  scheduled: boolean
  unpaidDue: boolean
  amountCents: number
  isNew: boolean
  /** Position in a recurring invoice series (1 = first bill). */
  seriesIndex?: number
  paymentId?: string
}

// ── The numbers ──

export function computeMembershipStats(data: MembershipSquareData): MembershipStats {
  const { today } = data
  const nameOf = (customerId?: string, fallback?: string) =>
    (customerId && data.customers.get(customerId)?.name) || fallback || 'Unknown customer'

  const seats: Seat[] = []
  const revenueByMonth = new Map<string, number>()
  const addRevenue = (date: string, cents: number) => {
    if (date < STATS_SINCE || date > today || cents <= 0) return
    revenueByMonth.set(date.slice(0, 7), (revenueByMonth.get(date.slice(0, 7)) ?? 0) + cents)
  }

  const subscriptionsById = new Map(data.subscriptions.subscriptions.map((s) => [s.id, s]))

  for (const inv of data.invoices) {
    if (inv.status === 'CANCELED' || inv.status === 'REFUNDED' || inv.status === 'DRAFT') continue
    // Bought before the window: only pre-paid time that reaches into it matters.
    const lineSeats = seatsForLines(inv.lines).filter(
      (s) => inv.dueDate >= STATS_SINCE || (s.prepaid && coverageEnd(inv.dueDate, s.months) >= STATS_SINCE),
    )
    if (lineSeats.length === 0) continue
    const paid = inv.status === 'PAID'
    if (inv.paidCents > 0) addRevenue(inv.dueDate, inv.paidCents)
    // Subscription invoices only count towards revenue; the subscription itself is tracked below.
    if (inv.subscriptionId && subscriptionsById.has(inv.subscriptionId)) continue

    const series = invoiceSeries(inv.number)
    const groupKey = series ? `series:${series.series}` : `invoice:${inv.id}`
    for (const s of lineSeats) {
      seats.push({
        groupKey: `${groupKey}:${planCategory(s.name)}`,
        billing: series ? 'Recurring invoice' : 'One-time invoice',
        customerId: inv.customerId,
        name: nameOf(inv.customerId, inv.customerName),
        plan: s.name,
        people: s.people,
        months: s.months,
        prepaid: s.prepaid,
        start: inv.dueDate,
        paid,
        scheduled: inv.status === 'SCHEDULED',
        unpaidDue: inv.status === 'UNPAID' || inv.status === 'PARTIALLY_PAID',
        amountCents: paid ? inv.paidCents / lineSeats.length : inv.amountCents / lineSeats.length,
        isNew: series ? series.index === 1 && inv.dueDate >= STATS_SINCE : inv.dueDate >= STATS_SINCE,
        seriesIndex: series?.index,
      })
    }
  }

  for (const p of data.webPayments) {
    const net = p.amountCents - p.refundedCents
    if (net <= 0) continue
    const m = p.note.match(/^(Pre-paid|Monthly) membership:\s*(.+)$/i)
    if (!m) continue
    const prepaid = m[1].toLowerCase() === 'pre-paid'
    const plan = m[2].trim()
    const months = prepaid ? inferPrepaidMonths(p.amountCents, plan, data.websitePlans, data.prepaidOptions) : 1
    if (p.date < STATS_SINCE && (!prepaid || coverageEnd(p.date, months) < STATS_SINCE)) continue
    addRevenue(p.date, net)
    seats.push({
      groupKey: `payment:${p.id}`,
      billing: prepaid ? 'Website pre-paid' : 'Website one month',
      customerId: p.customerId,
      name: nameOf(p.customerId),
      plan,
      people: 1,
      months,
      prepaid,
      start: p.date,
      paid: true,
      scheduled: false,
      unpaidDue: false,
      amountCents: net,
      isNew: true,
      paymentId: p.id,
    })
  }

  // Group seats into arrangements.
  const groups = new Map<string, Seat[]>()
  for (const s of seats) groups.set(s.groupKey, [...(groups.get(s.groupKey) ?? []), s])

  const arrangements: Arrangement[] = []
  for (const [key, group] of groups) {
    group.sort((a, b) => a.start.localeCompare(b.start))
    const paidSeats = group.filter((s) => s.paid)
    const latest = (paidSeats.at(-1) ?? group.at(-1))!
    const coveredUntil = paidSeats.reduce<string | undefined>((max, s) => {
      const end = coverageEnd(s.start, s.months)
      return !max || end > max ? end : max
    }, undefined)
    const upcoming = group.filter((s) => s.scheduled || (s.unpaidDue && s.start >= today)).map((s) => s.start).sort()
    const overdue = group.filter((s) => s.unpaidDue && s.start < today)
    const covered = coveredUntil !== undefined && coveredUntil >= today
    const first = group[0]
    const startDate =
      first.seriesIndex && first.seriesIndex > 1 ? addMonths(first.start, -(first.seriesIndex - 1) * first.months) : first.start
    let status: Arrangement['status']
    // Paid-up today → active. Otherwise an unpaid past-due invoice means overdue, even if Square
    // keeps scheduling new ones; a series with only future invoices (e.g. renewing tomorrow) is active.
    if (covered) status = 'active'
    else if (overdue.length > 0) status = 'overdue'
    else if (upcoming.length > 0) status = 'active'
    else status = 'ended'

    arrangements.push({
      key,
      customerId: latest.customerId,
      name: latest.name,
      plan: latest.plan,
      category: planCategory(latest.plan),
      people: latest.people,
      billing: latest.billing,
      prepaid: latest.prepaid,
      months: latest.months,
      startDate,
      startEstimated: startDate !== first.start || undefined,
      squarePaymentId: first.paymentId,
      coveredUntil,
      nextInvoiceDate: upcoming[0],
      overdueCents: overdue.reduce((sum, s) => sum + s.amountCents, 0),
      overdueSince: overdue[0]?.start,
      paidCents: paidSeats.reduce((sum, s) => sum + s.amountCents, 0),
      lastPaidOn: paidSeats.at(-1)?.start,
      lastPaidCents: paidSeats.at(-1)?.amountCents,
      isNew: group[0].isNew,
      status,
      renews: upcoming.length > 0,
      endedOn: status === 'ended' ? coveredUntil : undefined,
    })
  }

  for (const sub of data.subscriptions.subscriptions) {
    if ((sub.status === 'PENDING' && !sub.startDate) || /\btest\b/i.test(sub.planName)) continue
    const plan = sub.planName
    const pausedNow = !!sub.pausedFrom && sub.pausedFrom <= today && (!sub.resumesOn || sub.resumesOn > today)
    const status: Arrangement['status'] =
      sub.status === 'PAUSED' || (sub.status === 'ACTIVE' && pausedNow)
        ? 'paused'
        : sub.status === 'ACTIVE' || sub.status === 'PENDING'
          ? 'active'
          : 'ended'
    // Square's charged-through date is the next bill, unless a pause starts by then (billing restarts on resume).
    let nextBill = status === 'ended' || sub.canceledDate ? undefined : sub.chargedThroughDate
    if (nextBill && sub.pausedFrom && sub.pausedFrom <= nextBill) nextBill = sub.resumesOn
    arrangements.push({
      key: `subscription:${sub.id}`,
      customerId: sub.customerId,
      name: nameOf(sub.customerId),
      plan,
      category: planCategory(plan),
      people: 1,
      billing: 'Square subscription',
      prepaid: false,
      months: 1,
      startDate: sub.startDate ?? today,
      squareSubscriptionId: sub.id,
      pausedFrom: sub.pausedFrom,
      resumesOn: sub.resumesOn,
      coveredUntil: sub.chargedThroughDate ? addDays(sub.chargedThroughDate, -1) : undefined,
      nextInvoiceDate: nextBill,
      overdueCents: 0,
      paidCents: 0,
      isNew: (sub.startDate ?? today) >= STATS_SINCE,
      status,
      renews: !!nextBill,
      endedOn: status === 'ended' ? (sub.canceledDate ?? sub.chargedThroughDate) : undefined,
    })
  }

  // Someone who moved to another arrangement of the same plan type didn't leave.
  // Also true when they ended later on another plan: they left once, at the end of the last one.
  const lastEnd = new Map<string, string>()
  for (const a of arrangements) {
    const k = `${a.customerId ?? a.key}|${a.category}`
    const end = a.status === 'ended' ? (a.endedOn ?? '') : '9999-12-31'
    if (end > (lastEnd.get(k) ?? '')) lastEnd.set(k, end)
  }
  for (const a of arrangements) {
    if (a.status === 'ended' && (a.endedOn ?? '') < (lastEnd.get(`${a.customerId ?? a.key}|${a.category}`) ?? '')) a.switched = true
  }

  // A one-month website payment followed by a subscription (or a renewal bought
  // as a new pre-paid) is the same person: per customer and plan type, count the
  // largest current arrangement once.
  const current = arrangements.filter((a) => a.status !== 'ended')
  const perPerson = new Map<string, Arrangement>()
  for (const a of current) {
    const k = `${a.customerId ?? a.key}|${a.category}`
    const existing = perPerson.get(k)
    const rank = (x: Arrangement) => (x.status === 'active' ? 2 : x.status === 'paused' ? 1 : 0) * 100 + x.people
    if (!existing || rank(a) > rank(existing)) perPerson.set(k, a)
  }
  const counted = Array.from(perPerson.values())
  const sumPeople = (list: Arrangement[]) => list.reduce((n, a) => n + a.people, 0)

  const active = counted.filter((a) => a.status === 'active')
  const categories = new Map<string, { recurring: number; prepaid: number }>()
  for (const a of active) {
    const c = categories.get(a.category) ?? { recurring: 0, prepaid: 0 }
    if (a.prepaid) c.prepaid += a.people
    else c.recurring += a.people
    categories.set(a.category, c)
  }
  const billingCounts = new Map<Billing, number>()
  for (const a of active) billingCounts.set(a.billing, (billingCounts.get(a.billing) ?? 0) + a.people)

  // Month by month since STATS_SINCE.
  const months: MonthRow[] = []
  for (let m = STATS_SINCE.slice(0, 7); m <= today.slice(0, 7); m = addMonths(`${m}-01`, 1).slice(0, 7)) {
    const inMonth = (d?: string) => !!d && d.slice(0, 7) === m
    const prepaidSales = seats.filter((s) => s.prepaid && s.paid && inMonth(s.start))
    months.push({
      month: m,
      newPeople: sumPeople(arrangements.filter((a) => a.isNew && inMonth(a.startDate))),
      endedPeople: sumPeople(arrangements.filter((a) => a.status === 'ended' && !a.switched && inMonth(a.endedOn))),
      prepaidSales: prepaidSales.reduce((n, s) => n + s.people, 0),
      prepaidCents: prepaidSales.reduce((n, s) => n + s.amountCents, 0),
      revenueCents: revenueByMonth.get(m) ?? 0,
    })
  }

  // Current pre-paid (soonest expiry first), then ones that expired since the window began (latest first).
  const prepaidCurrent = arrangements
    .filter((a) => a.prepaid && a.status !== 'ended')
    .sort((a, b) => (a.coveredUntil ?? '').localeCompare(b.coveredUntil ?? ''))
  const prepaidExpired = arrangements
    .filter((a) => a.prepaid && a.status === 'ended' && !a.switched && (a.coveredUntil ?? '') >= STATS_SINCE)
    .sort((a, b) => (b.coveredUntil ?? '').localeCompare(a.coveredUntil ?? ''))
  const prepaid = [...prepaidCurrent, ...prepaidExpired]
  // Lapsed with an unpaid invoice, or still billing but with an earlier invoice left unpaid.
  const overdue = counted.filter((a) => a.overdueCents > 0).sort((a, b) => (a.overdueSince ?? '').localeCompare(b.overdueSince ?? ''))
  const ended = arrangements
    .filter((a) => a.status === 'ended' && !a.switched && (a.endedOn ?? '') >= STATS_SINCE)
    .sort((a, b) => (b.endedOn ?? '').localeCompare(a.endedOn ?? ''))
  const soon = addDays(today, 30)
  const endingSoon = counted
    .filter((a) => a.status === 'active' && !a.renews && a.coveredUntil && a.coveredUntil <= soon)
    .sort((a, b) => (a.coveredUntil ?? '').localeCompare(b.coveredUntil ?? ''))

  return {
    since: STATS_SINCE,
    today,
    activePeople: sumPeople(active),
    activeAccounts: new Set(active.map((a) => a.customerId ?? a.key)).size,
    prepaidPeople: sumPeople(active.filter((a) => a.prepaid)),
    recurringPeople: sumPeople(active.filter((a) => !a.prepaid)),
    pausedPeople: sumPeople(counted.filter((a) => a.status === 'paused')),
    overduePeople: sumPeople(overdue),
    overdueCents: overdue.reduce((n, a) => n + a.overdueCents, 0),
    revenueCents: months.reduce((n, m) => n + m.revenueCents, 0),
    prepaidSalesCents: months.reduce((n, m) => n + m.prepaidCents, 0),
    byCategory: Array.from(categories, ([category, c]) => ({ category, ...c, total: c.recurring + c.prepaid })).sort((a, b) => b.total - a.total),
    byBilling: Array.from(billingCounts, ([billing, people]) => ({ billing, people })).sort((a, b) => b.people - a.people),
    months,
    prepaid,
    overdue,
    ended,
    endingSoon,
    arrangements,
  }
}

// ── Loading from Square ──

async function post(path: string, body: object, context: string): Promise<Raw> {
  const res = await squareFetch(path, { method: 'POST', body: JSON.stringify(body), cache: 'no-store' })
  if (!res.ok) throw new Error(`Square ${context} ${res.status}: ${await res.text()}`)
  return (await res.json()) as Raw
}

async function loadInvoices(): Promise<Raw[]> {
  const out: Raw[] = []
  let cursor: string | undefined
  for (let page = 0; page < 30; page++) {
    const data = await post(
      '/invoices/search',
      { query: { filter: { location_ids: [LOCATION_ID] }, sort: { field: 'INVOICE_SORT_DATE', order: 'DESC' } }, limit: 200, cursor },
      'invoices search',
    )
    const invoices = (data.invoices as Raw[] | undefined) ?? []
    out.push(...invoices)
    cursor = data.cursor as string | undefined
    // Sorted newest first: stop once a whole page is older than the window.
    const newest = invoices.map(dueDateOf).sort().at(-1)
    if (!cursor || (newest && newest < STATS_SINCE)) break
  }
  return out.filter((inv) => dueDateOf(inv) >= STATS_SINCE)
}

function dueDateOf(inv: Raw): string {
  const req = ((inv.payment_requests as Raw[] | undefined) ?? [])[0]
  return (req?.due_date as string | undefined) ?? String(inv.scheduled_at ?? inv.created_at ?? '').slice(0, 10)
}

function linesOfOrder(order: Raw): InvoiceLine[] {
  const discountNames = new Map(((order.discounts as Raw[] | undefined) ?? []).map((d) => [d.uid as string, String(d.name ?? '')]))
  return ((order.line_items as Raw[] | undefined) ?? []).map((li) => ({
    name: String(li.name ?? ''),
    quantity: Number(li.quantity ?? 1) || 1,
    discounts: ((li.applied_discounts as Raw[] | undefined) ?? []).map((d) => discountNames.get(d.discount_uid as string) ?? ''),
  }))
}

async function loadOrderLines(orderIds: string[]): Promise<Map<string, InvoiceLine[]>> {
  const lines = new Map<string, InvoiceLine[]>()
  for (let i = 0; i < orderIds.length; i += 100) {
    const data = await post('/orders/batch-retrieve', { location_id: LOCATION_ID, order_ids: orderIds.slice(i, i + 100) }, 'orders')
    for (const order of (data.orders as Raw[] | undefined) ?? []) lines.set(order.id as string, linesOfOrder(order))
  }
  return lines
}

/** Start of a Toronto calendar day, as a UTC timestamp for Square's time filters. */
const torontoDayStart = (date: string) => getUtcRangeForEasternDate(date).startAt.toISOString()

/**
 * Paid orders with a pre-paid discount from before the window (invoices, the
 * register), shaped like invoices so they're counted the same way.
 */
async function loadEarlierPrepaidOrders(from: string, to: string): Promise<StatsInvoice[]> {
  const out: StatsInvoice[] = []
  let cursor: string | undefined
  for (let page = 0; page < 20; page++) {
    const data = await post(
      '/orders/search',
      {
        location_ids: [LOCATION_ID],
        limit: 500,
        cursor,
        query: {
          filter: {
            date_time_filter: { closed_at: { start_at: torontoDayStart(from), end_at: torontoDayStart(to) } },
            state_filter: { states: ['COMPLETED'] },
          },
          sort: { sort_field: 'CLOSED_AT' },
        },
      },
      'orders search',
    )
    for (const order of (data.orders as Raw[] | undefined) ?? []) {
      if (!((order.discounts as Raw[] | undefined) ?? []).some((d) => parsePrepaidMembershipDiscountName(String(d.name ?? '')))) continue
      const total = Number((order.total_money as Raw | undefined)?.amount ?? 0)
      const returned = (order.return_amounts as Raw | undefined)?.total_money as Raw | undefined
      const refunded = Number(returned?.amount ?? 0)
      out.push({
        id: order.id as string,
        number: '',
        status: refunded >= total && total > 0 ? 'REFUNDED' : 'PAID',
        dueDate: torontoDate(new Date(order.closed_at as string)),
        customerId: order.customer_id as string | undefined,
        amountCents: total,
        paidCents: total - refunded,
        lines: linesOfOrder(order),
      })
    }
    cursor = data.cursor as string | undefined
    if (!cursor) break
  }
  return out
}

async function loadWebPayments(from: string, to?: string, onlyPrepaid = false): Promise<StatsWebPayment[]> {
  const out: StatsWebPayment[] = []
  let cursor: string | undefined
  for (let page = 0; page < 50; page++) {
    const q = new URLSearchParams({
      begin_time: torontoDayStart(from),
      ...(to ? { end_time: torontoDayStart(to) } : {}),
      location_id: LOCATION_ID,
      limit: '100',
      ...(cursor ? { cursor } : {}),
    })
    const res = await squareFetch(`/payments?${q}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`Square payments ${res.status}: ${await res.text()}`)
    const data = (await res.json()) as Raw
    for (const p of (data.payments as Raw[] | undefined) ?? []) {
      if (p.status !== 'COMPLETED') continue
      const note = typeof p.note === 'string' ? p.note : ''
      if (!(onlyPrepaid ? /^pre-paid membership:/i : /membership:/i).test(note)) continue
      out.push({
        id: p.id as string,
        date: torontoDate(new Date(p.created_at as string)),
        amountCents: Number((p.amount_money as Raw | undefined)?.amount ?? 0),
        refundedCents: Number((p.refunded_money as Raw | undefined)?.amount ?? 0),
        note,
        customerId: p.customer_id as string | undefined,
      })
    }
    cursor = data.cursor as string | undefined
    if (!cursor) break
  }
  return out
}

async function loadWebsitePricing(): Promise<{ websitePlans: WebsitePlanPrice[]; prepaidOptions: PrepaidOption[] }> {
  const [items, discounts] = await Promise.all([fetchCatalogItems(), fetchCatalogDiscounts()])
  const websitePlans: WebsitePlanPrice[] = []
  for (const item of items.filter(isWebsiteMembershipItem)) {
    for (const v of item.itemData.variations) {
      const cents = Number(v.itemVariationData.priceMoney?.amount)
      if (item.itemData.name && cents > 0) websitePlans.push({ name: item.itemData.name, monthlyCents: cents })
    }
  }
  const prepaidOptions: PrepaidOption[] = []
  for (const d of discounts) {
    const duration = parsePrepaidMembershipDiscountName(d.name)
    if (!duration || !d.percentage) continue
    const months = duration.unit === 'year' ? duration.quantity * 12 : duration.unit === 'month' ? duration.quantity : 0
    if (months > 0) prepaidOptions.push({ months, percentOff: d.percentage })
  }
  return { websitePlans, prepaidOptions }
}

export async function loadMembershipSquareData(): Promise<MembershipSquareData> {
  const today = torontoDate()
  // A pre-paid plan bought up to a year ago can still be running today.
  const lookbackFrom = addMonths(today, -PREPAID_LOOKBACK_MONTHS)
  const lookback = lookbackFrom < STATS_SINCE
  const [rawInvoices, windowPayments, earlierPayments, earlierOrders, subscriptions, pricing] = await Promise.all([
    loadInvoices(),
    loadWebPayments(STATS_SINCE),
    lookback ? loadWebPayments(lookbackFrom, STATS_SINCE, true) : Promise.resolve([]),
    lookback ? loadEarlierPrepaidOrders(lookbackFrom, STATS_SINCE) : Promise.resolve([]),
    fetchSquareMembers(),
    loadWebsitePricing(),
  ])
  const webPayments = [...earlierPayments, ...windowPayments]
  const orderLines = await loadOrderLines(Array.from(new Set(rawInvoices.map((i) => i.order_id as string).filter(Boolean))))

  const invoices: StatsInvoice[] = rawInvoices.map((inv) => {
    const req = ((inv.payment_requests as Raw[] | undefined) ?? [])[0] ?? {}
    const recipient = (inv.primary_recipient ?? {}) as Raw
    const name = [recipient.given_name, recipient.family_name].filter((p) => typeof p === 'string' && p.trim()).join(' ')
    return {
      id: inv.id as string,
      number: String(inv.invoice_number ?? ''),
      status: String(inv.status ?? ''),
      dueDate: dueDateOf(inv),
      customerId: recipient.customer_id as string | undefined,
      customerName: name || undefined,
      subscriptionId: inv.subscription_id as string | undefined,
      amountCents: Number((req.computed_amount_money as Raw | undefined)?.amount ?? 0),
      paidCents: Number((req.total_completed_amount_money as Raw | undefined)?.amount ?? 0),
      lines: orderLines.get(inv.order_id as string) ?? [],
    }
  })
  invoices.push(...earlierOrders)

  // Contact details for everyone who pays (the member list sync needs email and phone, not just names).
  const customers = new Map(subscriptions.customers)
  const missing = Array.from(
    new Set([...webPayments.map((p) => p.customerId), ...invoices.map((i) => i.customerId)].filter((id): id is string => !!id && !customers.has(id))),
  )
  if (missing.length > 0) for (const [id, c] of await fetchCustomers(missing)) customers.set(id, c)

  return { today, invoices, webPayments, subscriptions, customers, ...pricing }
}
