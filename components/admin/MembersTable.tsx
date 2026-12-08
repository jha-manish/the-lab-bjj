'use client'

import { useMemo, useState } from 'react'
import { MEMBER_STATUSES as STATUSES, type Member, type MemberStatus } from '@/lib/admin/member-types'
import { planCategory } from '@/lib/memberships'

const STATUS_STYLES: Record<MemberStatus, string> = {
  Active: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  Paused: 'bg-amber-400/15 text-amber-300 border-amber-400/30',
  Overdue: 'bg-red-500/15 text-red-300 border-red-500/30',
  Pending: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  Expired: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  Cancelled: 'bg-zinc-700/40 text-gray-400 border-white/10',
  'No membership': 'bg-zinc-800 text-gray-300 border-white/10',
}

const KIND_LABELS: Record<NonNullable<Member['kind']>, string> = {
  subscription: 'Subscription',
  prepaid: 'Pre-paid',
  drop_in: 'Drop-in',
  comp: 'Comp',
}

/** How the membership is billed, e.g. "Recurring invoice · monthly" or "Pre-paid 6 months · website". */
function billingLabel(m: Member) {
  const months = m.periodMonths ?? 1
  switch (m.billing) {
    case 'square_subscription':
      return 'Square subscription · monthly'
    case 'recurring_invoice':
      return months > 1 ? `Recurring invoice · pre-paid every ${months} months` : 'Recurring invoice · monthly'
    case 'invoice':
      return months > 1 ? `Pre-paid ${months} months · invoice` : 'One-time invoice · 1 month'
    case 'website':
      return months > 1 ? `Pre-paid ${months} months · website` : 'Website · 1 month'
    default:
      return m.kind ? KIND_LABELS[m.kind] : undefined
  }
}

const money = (cents: number) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(cents / 100)

type StatusFilter = MemberStatus | 'All' | 'Pre-paid'

const PLAN_GROUPS = ['Adults', "Women's", 'Youth'] as const
type PlanGroup = (typeof PLAN_GROUPS)[number]

/** Youth and Women's plans by name; every other plan (Adult, Student, First Responders, Legacy…) is an adult plan. */
function planGroup(plan: string): PlanGroup {
  const category = planCategory(plan)
  if (category === 'Youth / Kids') return 'Youth'
  if (category === "Women's Only") return "Women's"
  return 'Adults'
}

/** Plan groups across all of a row's memberships (a parent paying for Adult + Youth is in both). */
function planGroupsOf(m: Member) {
  return new Set([m.plan, ...m.otherMemberships.map((o) => o.plan)].filter((p): p is string => !!p).map(planGroup))
}

/**
 * Every membership on the row that's active today, with how many people it covers and whether it's
 * pre-paid. Two of the same plan type for one person (e.g. a duplicate invoice series) count once,
 * the same way the dashboard counts them.
 */
function activeMemberships(m: Member) {
  const primary =
    m.status === 'Active'
      ? [{ plan: m.plan ?? '', prepaid: m.kind === 'prepaid' && (m.periodMonths ?? 2) > 1, people: m.peopleCount, paidThrough: m.paidThrough }]
      : []
  const others = m.otherMemberships
    .filter((o) => o.status === 'Active')
    .map((o) => ({ plan: o.plan, prepaid: o.prepaid, people: o.peopleCount, paidThrough: o.paidThrough }))
  const byType = new Map<string, (typeof primary)[number]>()
  for (const a of [...primary, ...others]) {
    const key = planCategory(a.plan)
    const existing = byType.get(key)
    if (!existing || a.people > existing.people) byType.set(key, a)
  }
  return Array.from(byType.values())
}

/** Earliest expiry among the row's current pre-paid memberships, or undefined if none. */
function prepaidUntil(m: Member) {
  return activeMemberships(m)
    .filter((a) => a.prepaid)
    .map((a) => a.paidThrough ?? '9999-12-31')
    .sort()[0]
}

function formatDate(value?: string) {
  if (!value) return '—'
  // Timestamps (waivers) are ISO UTC; show the Toronto date.
  if (value.includes('T')) {
    return new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: 'short', day: 'numeric' })
  }
  // Square dates are YYYY-MM-DD; show them without a timezone shift.
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (ymd) {
    const d = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]))
    return d.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' })
  }
  return value
}

function toCsv(members: Member[]) {
  const header = [
    'Name',
    'Age',
    'Parent/guardian',
    'Email',
    'Phone',
    'Status',
    'Plan',
    'Billing',
    'People',
    'Paid by',
    'Started',
    'Paid through',
    'Next bill',
    'Overdue since',
    'Overdue amount',
    'Ends / cancelled on',
    'Other memberships',
    'Waiver signed',
    'Emergency contact',
    'Emergency phone',
    'Trial bookings',
    'Square customer ID',
    'Photo on file',
  ]
  const escape = (v: string | undefined) => {
    const s = v ?? ''
    // Quote everything; also neutralise spreadsheet formula injection.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s
    return `"${safe.replace(/"/g, '""')}"`
  }
  const rows = members.map((m) =>
    [
      m.name,
      m.age?.toString(),
      m.guardianName,
      m.email,
      m.phone,
      m.status,
      m.plan,
      billingLabel(m),
      String(m.peopleCount),
      m.payerName,
      m.startDate,
      m.paidThrough,
      m.nextBillingDate,
      m.overdueSince,
      m.overdueCents ? (m.overdueCents / 100).toFixed(2) : undefined,
      m.endDate,
      m.otherMemberships.map((s) => `${s.plan} (${s.status})`).join('; '),
      m.waiverSignedAt,
      m.emergencyContact,
      m.emergencyPhone,
      String(m.trialBookings),
      m.squareCustomerId,
      m.photoTakenAt ? 'yes' : 'no',
    ]
      .map(escape)
      .join(','),
  )
  return [header.map(escape).join(','), ...rows].join('\r\n')
}

function MemberPhoto({ member }: { member: Member }) {
  if (!member.photoTakenAt) {
    return (
      <div
        className="w-12 h-12 shrink-0 rounded-lg border border-dashed border-white/15 flex items-center justify-center text-[10px] leading-tight text-center text-gray-600"
        title="No photo on file"
      >
        No photo
      </div>
    )
  }
  // The timestamp in the URL busts the browser cache when a photo is replaced.
  const src = `/api/admin/photos/${encodeURIComponent(member.key)}?v=${encodeURIComponent(member.photoTakenAt)}`
  return (
    <a href={src} target="_blank" rel="noreferrer" className="shrink-0" title="Open full photo">
      {/* eslint-disable-next-line @next/next/no-img-element -- staff-only image behind Access; next/image's optimiser can't fetch it */}
      <img src={src} alt={`Photo of ${member.name}`} loading="lazy" className="w-12 h-12 rounded-lg object-cover border border-white/10" />
    </a>
  )
}

export default function MembersTable({ members }: { members: Member[] }) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('Active')
  const [missingWaiverOnly, setMissingWaiverOnly] = useState(false)
  const [group, setGroup] = useState<PlanGroup | 'All'>('All')

  const counts = useMemo(() => {
    const c = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<MemberStatus, number>
    for (const m of members) c[m.status]++
    return c
  }, [members])

  // People training today: every active membership counts its people (one invoice can cover two kids).
  const current = useMemo(() => {
    let monthly = 0
    let prepaid = 0
    let prepaidRows = 0
    for (const m of members) {
      const active = activeMemberships(m).filter((a) => group === 'All' || planGroup(a.plan) === group)
      for (const a of active) {
        if (a.prepaid) prepaid += a.people
        else monthly += a.people
      }
      if (active.some((a) => a.prepaid)) prepaidRows++
    }
    return { monthly, prepaid, total: monthly + prepaid, prepaidRows }
  }, [members, group])

  const missingWaiverCount = useMemo(() => members.filter((m) => !m.waiverSignedAt && m.status === 'Active').length, [members])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const qDigits = q.replace(/\D/g, '')
    const rows = members.filter((m) => {
      if (status === 'Pre-paid' ? prepaidUntil(m) === undefined : status !== 'All' && m.status !== status) return false
      if (missingWaiverOnly && m.waiverSignedAt) return false
      if (group !== 'All' && !planGroupsOf(m).has(group)) return false
      if (!q) return true
      return (
        m.name.toLowerCase().includes(q) ||
        (m.guardianName ?? '').toLowerCase().includes(q) ||
        (m.email ?? '').toLowerCase().includes(q) ||
        (m.plan ?? '').toLowerCase().includes(q) ||
        (qDigits.length >= 3 && (m.phone ?? '').replace(/\D/g, '').includes(qDigits))
      )
    })
    // Pre-paid: soonest to expire first.
    return status === 'Pre-paid' ? rows.sort((a, b) => (prepaidUntil(a) ?? '').localeCompare(prepaidUntil(b) ?? '')) : rows
  }, [members, query, status, missingWaiverOnly, group])

  // Rows in the chosen status (and waiver filter) for each plan group, for the chip counts.
  const groupCounts = useMemo(() => {
    const inStatus = members.filter(
      (m) =>
        (status === 'Pre-paid' ? prepaidUntil(m) !== undefined : status === 'All' || m.status === status) &&
        !(missingWaiverOnly && m.waiverSignedAt),
    )
    const c: Record<PlanGroup | 'All', number> = { All: inStatus.length, Adults: 0, "Women's": 0, Youth: 0 }
    for (const m of inStatus) for (const g of planGroupsOf(m)) c[g]++
    return c
  }, [members, status, missingWaiverOnly])

  function downloadCsv() {
    const blob = new Blob([toCsv(filtered)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `lab-members-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const filterButton = (value: StatusFilter, label: string, count: number) => (
    <button
      key={value}
      type="button"
      onClick={() => setStatus(value)}
      className={`text-sm font-semibold px-3 py-1.5 rounded-full border transition-colors ${
        status === value ? 'bg-teal-500 text-black border-teal-500' : 'bg-zinc-900 text-gray-300 border-white/10 hover:border-white/30'
      }`}
    >
      {label} <span className="opacity-70">{count}</span>
    </button>
  )

  return (
    <div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {[
          {
            label: group === 'All' ? 'Current members today' : `Current ${group === 'Youth' ? 'youth' : group === 'Adults' ? 'adult' : "women's"} members today`,
            value: current.total,
            note: `${current.monthly} monthly + ${current.prepaid} pre-paid`,
          },
          { label: 'Pre-paid, still running', value: current.prepaid, note: 'Paid 3, 6 or 12 months up front' },
          { label: 'Payment overdue', value: counts.Overdue },
          { label: 'Active, no waiver on file', value: missingWaiverCount },
        ].map((s) => (
          <div key={s.label} className="bg-zinc-900 border border-white/10 rounded-xl px-4 py-3">
            <p className="text-2xl font-black">{s.value}</p>
            <p className="text-xs text-gray-400">{s.label}</p>
            {s.note && <p className="text-xs text-gray-500 mt-0.5">{s.note}</p>}
          </div>
        ))}
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center gap-3 mb-4">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, email, phone or plan"
          aria-label="Search members"
          className="w-full lg:w-80 bg-zinc-900 border border-white/10 rounded-lg px-4 py-2.5 text-white placeholder-gray-500 focus:outline-none focus:border-teal-500"
        />
        <div className="flex flex-wrap gap-2">
          {filterButton('All', 'All', members.length)}
          {STATUSES.flatMap((s) =>
            s === 'Active' ? [filterButton(s, s, counts[s]), filterButton('Pre-paid', 'Pre-paid', current.prepaidRows)] : [filterButton(s, s, counts[s])],
          )}
        </div>
        <div className="flex items-center gap-3 lg:ml-auto">
          <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={missingWaiverOnly}
              onChange={(e) => setMissingWaiverOnly(e.target.checked)}
              className="accent-teal-500"
            />
            Missing waiver
          </label>
          <button
            type="button"
            onClick={downloadCsv}
            className="text-sm font-semibold bg-zinc-800 hover:bg-zinc-700 border border-white/10 px-3 py-1.5 rounded-lg"
          >
            Export CSV
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 mr-1">Plan</span>
        {(['All', ...PLAN_GROUPS] as const).map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setGroup(g)}
            aria-pressed={group === g}
            className={`text-sm font-semibold px-3 py-1.5 rounded-full border transition-colors ${
              group === g ? 'bg-white text-black border-white' : 'bg-zinc-900 text-gray-300 border-white/10 hover:border-white/30'
            }`}
          >
            {g === 'All' ? 'All plans' : g} <span className="opacity-70">{groupCounts[g]}</span>
          </button>
        ))}
      </div>

      <p className="text-xs text-gray-500 mb-2">
        Showing {filtered.length} of {members.length}
      </p>

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-zinc-900 text-left text-xs uppercase tracking-wider text-gray-400">
            <tr>
              <th className="px-4 py-3 font-semibold">Member</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Plan</th>
              <th className="px-4 py-3 font-semibold whitespace-nowrap">Started</th>
              <th className="px-4 py-3 font-semibold whitespace-nowrap">Paid through</th>
              <th className="px-4 py-3 font-semibold whitespace-nowrap">Next bill</th>
              <th className="px-4 py-3 font-semibold">Waiver</th>
              <th className="px-4 py-3 font-semibold whitespace-nowrap">Emergency contact</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-gray-500">
                  No members match.
                </td>
              </tr>
            )}
            {filtered.map((m) => (
              <tr key={m.key} className="align-top hover:bg-white/[0.02]">
                <td className="px-4 py-3 min-w-64">
                  <div className="flex gap-3">
                    <MemberPhoto member={m} />
                    <div className="min-w-0">
                      <p className="font-semibold text-white">
                        {m.name}
                        {m.age !== undefined && <span className="ml-1.5 text-xs font-normal text-gray-500">age {m.age}</span>}
                      </p>
                      {m.guardianName && <p className="text-xs text-gray-500">Parent: {m.guardianName}</p>}
                      {m.email && (
                        <a href={`mailto:${m.email}`} className="block text-gray-400 hover:text-teal-300 break-all">
                          {m.email}
                        </a>
                      )}
                      {m.phone && (
                        <a href={`tel:${m.phone}`} className="block text-gray-400 hover:text-teal-300">
                          {m.phone}
                        </a>
                      )}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <span className={`inline-block whitespace-nowrap text-xs font-semibold px-2 py-0.5 rounded border ${STATUS_STYLES[m.status]}`}>
                    {m.status}
                  </span>
                  {(m.status === 'Cancelled' || m.status === 'Expired') && m.endDate && (
                    <p className="text-xs text-gray-500 mt-1 whitespace-nowrap">on {formatDate(m.endDate)}</p>
                  )}
                  {m.status === 'Active' && m.kind === 'prepaid' && (m.periodMonths ?? 2) > 1 && m.paidThrough && (
                    <p className="text-xs text-gray-400 mt-1 whitespace-nowrap">Pre-paid until {formatDate(m.paidThrough)}</p>
                  )}
                  {m.status === 'Paused' && m.resumesOn && (
                    <p className="text-xs text-gray-500 mt-1 whitespace-nowrap">until {formatDate(m.resumesOn)}</p>
                  )}
                  {m.overdueSince && (
                    <p className="text-xs text-red-300/80 mt-1 whitespace-nowrap">
                      {m.status === 'Overdue' ? '' : 'Unpaid: '}
                      {m.overdueCents ? `${money(m.overdueCents)} ` : ''}since {formatDate(m.overdueSince)}
                    </p>
                  )}
                  {m.trialBookings > 0 && (
                    <p className="text-xs text-gray-500 mt-1 whitespace-nowrap">
                      {m.trialBookings} trial booking{m.trialBookings > 1 ? 's' : ''}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 min-w-40">
                  <p className="text-gray-200">
                    {m.plan ?? '—'}
                    {m.peopleCount > 1 && <span className="text-xs text-gray-400"> ×{m.peopleCount} people</span>}
                  </p>
                  {billingLabel(m) && (
                    <p className="text-xs text-gray-500">
                      {billingLabel(m)}
                      {m.payerName ? ` · paid by ${m.payerName}` : ''}
                    </p>
                  )}
                  {m.otherMemberships.map((s, i) => (
                    <p key={i} className="text-xs text-gray-500">
                      + {s.plan} ({s.status})
                    </p>
                  ))}
                </td>
                <td className="px-4 py-3 whitespace-nowrap text-gray-300">{formatDate(m.startDate)}</td>
                <td className="px-4 py-3 whitespace-nowrap text-gray-300">{formatDate(m.paidThrough)}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {m.nextBillingDate ? (
                    <span className="text-gray-300">{formatDate(m.nextBillingDate)}</span>
                  ) : m.status === 'Active' && m.billing ? (
                    <span className="text-amber-300 text-xs font-semibold">Not renewing</span>
                  ) : (
                    <span className="text-gray-500">—</span>
                  )}
                  {m.pausedFrom && m.status !== 'Paused' && (
                    <p className="text-xs text-gray-500 mt-1">
                      Paused {formatDate(m.pausedFrom)}–{formatDate(m.resumesOn)}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {m.waiverSignedAt ? (
                    <span className="text-gray-300" title={m.waiverSource === 'web' ? 'Signed on the website' : m.waiverSource}>
                      {formatDate(m.waiverSignedAt)}
                    </span>
                  ) : (
                    <span className="text-amber-300 font-semibold">Missing</span>
                  )}
                </td>
                <td className="px-4 py-3 min-w-44">
                  {m.emergencyContact || m.emergencyPhone ? (
                    <>
                      <p className="text-gray-300">{m.emergencyContact ?? '—'}</p>
                      {m.emergencyPhone && (
                        <a href={`tel:${m.emergencyPhone}`} className="text-gray-400 hover:text-teal-300">
                          {m.emergencyPhone}
                        </a>
                      )}
                    </>
                  ) : (
                    <span className="text-gray-600">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
