import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import AdminHeader from '@/components/admin/AdminHeader'
import RefreshSquareButton from '@/components/admin/RefreshSquareButton'
import { checkAdminAccess } from '@/lib/admin/access'
import { getDb, type D1Database } from '@/lib/db'
import { computeMembershipStats, type Arrangement, type MembershipStats } from '@/lib/admin/membership-stats'
import { getMembershipSquareData } from '@/lib/admin/square-cache'

export const runtime = 'edge'
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Dashboard',
  robots: { index: false, follow: false },
}

const money = (cents: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 }).format(cents / 100)

const day = (date?: string) =>
  date ? new Date(`${date}T12:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }) : '—'

const monthName = (ym: string) =>
  new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', month: 'long', year: 'numeric' })

function daysUntil(date: string | undefined, today: string) {
  if (!date) return undefined
  return Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000)
}

function Tile({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="rounded-xl border border-white/10 bg-zinc-900 p-5">
      <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">{label}</p>
      <p className="text-4xl font-black text-white mt-2 tabular-nums">{value}</p>
      {note && <p className="text-xs text-gray-500 mt-2">{note}</p>}
    </div>
  )
}

function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-xl font-black text-white">{title}</h2>
      {note && <p className="text-xs text-gray-500 mt-1 mb-3 max-w-3xl">{note}</p>}
      <div className={`overflow-x-auto rounded-xl border border-white/10 ${note ? '' : 'mt-3'}`}>{children}</div>
    </section>
  )
}

const th = 'text-left text-xs font-semibold uppercase tracking-wider text-gray-400 px-4 py-3 bg-zinc-900 whitespace-nowrap'
const thNum = `${th} text-right`
const td = 'px-4 py-3 text-sm text-gray-200 border-t border-white/5 whitespace-nowrap'
const tdNum = `${td} text-right tabular-nums`

function Empty({ cols, text }: { cols: number; text: string }) {
  return (
    <tr>
      <td colSpan={cols} className={`${td} text-gray-500`}>
        {text}
      </td>
    </tr>
  )
}

function PrepaidTable({ rows, today, trainees }: { rows: Arrangement[]; today: string; trainees: Record<string, string> }) {
  return (
    <table className="w-full">
      <thead>
        <tr>
          <th className={th}>Member</th>
          <th className={th}>Plan</th>
          <th className={thNum}>Length</th>
          <th className={th}>Bought</th>
          <th className={thNum}>Paid</th>
          <th className={th}>Expires</th>
          <th className={th}>Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && <Empty cols={7} text="No pre-paid memberships." />}
        {rows.map((a) => {
          const left = daysUntil(a.coveredUntil, today)
          const trainee = trainees[a.key]
          const expired = a.status === 'ended'
          return (
            <tr key={a.key} className={expired ? 'opacity-60' : undefined}>
              <td className={`${td} font-semibold text-white`}>
                {trainee ?? a.name}
                {a.people > 1 && <span className="ml-2 text-xs font-normal text-gray-400">×{a.people} people</span>}
                {trainee && trainee !== a.name && <p className="text-xs font-normal text-gray-500">paid by {a.name}</p>}
              </td>
              <td className={td}>
                {a.plan}
                <p className="text-xs text-gray-500">{a.billing}</p>
              </td>
              <td className={tdNum}>{a.months} months</td>
              <td className={td}>{day(a.lastPaidOn ?? a.startDate)}</td>
              <td className={tdNum}>{a.lastPaidCents ? money(a.lastPaidCents) : '—'}</td>
              <td className={`${td} font-semibold text-white`}>{day(a.coveredUntil)}</td>
              <td className={td}>
                {expired ? (
                  <span className="text-gray-400">Expired</span>
                ) : a.renews && a.nextInvoiceDate ? (
                  <span className="text-gray-300">Renews by invoice {day(a.nextInvoiceDate)}</span>
                ) : (
                  <span className={left !== undefined && left <= 14 ? 'text-amber-300 font-semibold' : 'text-gray-300'}>
                    {left === 0 ? 'Last day today' : `${left} days left`}
                  </span>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function PeopleTable({ rows, today, kind }: { rows: Arrangement[]; today: string; kind: 'ending' | 'overdue' | 'ended' }) {
  return (
    <table className="w-full">
      <thead>
        <tr>
          <th className={th}>Name</th>
          <th className={th}>Plan</th>
          <th className={th}>Billed by</th>
          {kind === 'overdue' ? (
            <>
              <th className={th}>Unpaid since</th>
              <th className={thNum}>Owing</th>
            </>
          ) : kind === 'ended' ? (
            <th className={th}>Last day paid for</th>
          ) : (
            <>
              <th className={th}>Paid through</th>
              <th className={thNum}>Days left</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && <Empty cols={8} text="No one right now." />}
        {rows.map((a) => {
          const left = daysUntil(a.coveredUntil, today)
          return (
            <tr key={a.key}>
              <td className={`${td} font-semibold text-white`}>
                {a.name}
                {a.people > 1 && <span className="ml-2 text-xs font-normal text-gray-400">×{a.people} people</span>}
              </td>
              <td className={td}>{a.plan}</td>
              <td className={`${td} text-gray-400`}>{a.billing}</td>
              {kind === 'overdue' ? (
                <>
                  <td className={td}>{day(a.overdueSince)}</td>
                  <td className={tdNum}>{money(a.overdueCents)}</td>
                </>
              ) : kind === 'ended' ? (
                <td className={td}>{day(a.endedOn)}</td>
              ) : (
                <>
                  <td className={td}>{day(a.coveredUntil)}</td>
                  <td className={`${tdNum} ${left !== undefined && left <= 14 ? 'text-amber-300 font-semibold' : ''}`}>{left ?? '—'}</td>
                </>
              )}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Dashboard({ stats, trainees }: { stats: MembershipStats; trainees: Record<string, string> }) {
  const newSince = stats.months.reduce((n, m) => n + m.newPeople, 0)
  const endedSince = stats.months.reduce((n, m) => n + m.endedPeople, 0)
  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile
          label="Active members"
          value={stats.activePeople}
          note={`${stats.activeAccounts} paying accounts · ${stats.recurringPeople} monthly, ${stats.prepaidPeople} pre-paid`}
        />
        <Tile label="Pre-paid (bulk)" value={stats.prepaidPeople} note={`${money(stats.prepaidSalesCents)} in pre-paid sales since ${day(stats.since)}`} />
        <Tile
          label="Payment overdue"
          value={stats.overduePeople}
          note={stats.overduePeople > 0 ? `${money(stats.overdueCents)} unpaid on Square invoices` : 'Nothing unpaid'}
        />
        <Tile label="Collected since Sep 1" value={money(stats.revenueCents)} note={`Membership payments incl. HST · ${newSince} joined, ${endedSince} left`} />
      </div>
      {stats.pausedPeople > 0 && <p className="text-xs text-gray-400 mt-3">{stats.pausedPeople} paused (not counted as active).</p>}

      <div className="grid lg:grid-cols-2 gap-x-6">
        <Section title="Active members by plan">
          <table className="w-full">
            <thead>
              <tr>
                <th className={th}>Plan</th>
                <th className={thNum}>Monthly</th>
                <th className={thNum}>Pre-paid</th>
                <th className={thNum}>Total</th>
              </tr>
            </thead>
            <tbody>
              {stats.byCategory.length === 0 && <Empty cols={4} text="No active members found." />}
              {stats.byCategory.map((c) => (
                <tr key={c.category}>
                  <td className={`${td} font-semibold text-white`}>{c.category}</td>
                  <td className={tdNum}>{c.recurring || '—'}</td>
                  <td className={tdNum}>{c.prepaid || '—'}</td>
                  <td className={`${tdNum} font-semibold text-white`}>{c.total}</td>
                </tr>
              ))}
              <tr>
                <td className={`${td} font-black text-white`}>All plans</td>
                <td className={`${tdNum} font-black text-white`}>{stats.recurringPeople}</td>
                <td className={`${tdNum} font-black text-white`}>{stats.prepaidPeople}</td>
                <td className={`${tdNum} font-black text-white`}>{stats.activePeople}</td>
              </tr>
            </tbody>
          </table>
        </Section>

        <Section title="How active members pay">
          <table className="w-full">
            <thead>
              <tr>
                <th className={th}>Billed by</th>
                <th className={thNum}>Members</th>
              </tr>
            </thead>
            <tbody>
              {stats.byBilling.map((b) => (
                <tr key={b.billing}>
                  <td className={`${td} font-semibold text-white`}>{b.billing}</td>
                  <td className={tdNum}>{b.people}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>

      <Section
        title="Month by month"
        note="Joined counts new sign-ups only, not people already on a recurring invoice before September. Left means their paid time ran out with nothing scheduled to renew it (switching plans doesn't count)."
      >
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>Month</th>
              <th className={thNum}>Joined</th>
              <th className={thNum}>Left</th>
              <th className={thNum}>Pre-paid sold</th>
              <th className={thNum}>Pre-paid sales</th>
              <th className={thNum}>Collected (incl. HST)</th>
            </tr>
          </thead>
          <tbody>
            {stats.months.map((m) => (
              <tr key={m.month}>
                <td className={`${td} font-semibold text-white`}>
                  {monthName(m.month)}
                  {m.month === stats.today.slice(0, 7) && <span className="ml-2 text-xs font-normal text-gray-500">so far</span>}
                </td>
                <td className={tdNum}>{m.newPeople}</td>
                <td className={tdNum}>{m.endedPeople}</td>
                <td className={tdNum}>{m.prepaidSales}</td>
                <td className={tdNum}>{money(m.prepaidCents)}</td>
                <td className={tdNum}>{money(m.revenueCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section
        title={`Pre-paid members (${stats.prepaidPeople} active)`}
        note="Paid for 3, 6 or 12 months up front, on a Square invoice or on the website, counted as active from the day they bought it until it runs out. Includes plans bought up to a year before September that are still running, then ones that expired since September 1. Older website purchases don't record the length, so it's worked out from the price paid."
      >
        <PrepaidTable rows={stats.prepaid} today={stats.today} trainees={trainees} />
      </Section>

      <Section title={`Ending soon, not renewing (${stats.endingSoon.length})`} note="Members whose paid time (monthly or pre-paid) runs out in the next 30 days with no invoice or subscription set to renew it.">
        <PeopleTable rows={stats.endingSoon} today={stats.today} kind="ending" />
      </Section>

      <Section title={`Payment overdue (${stats.overdue.length})`} note="Square invoices past their due date and still unpaid. Some of these people are still being billed each month, so they also count as active.">
        <PeopleTable rows={stats.overdue} today={stats.today} kind="overdue" />
      </Section>

      <Section title={`Left since ${day(stats.since)} (${stats.ended.length})`}>
        <PeopleTable rows={stats.ended} today={stats.today} kind="ended" />
      </Section>
    </>
  )
}

/**
 * Who actually trains on each pre-paid membership, from the database: a parent
 * buying for a child is the Square customer, but the site records the child.
 * Keyed like Arrangement.key.
 */
async function loadPrepaidTrainees(db: D1Database): Promise<Record<string, string>> {
  const rows = await db
    .prepare(
      `SELECT m.square_payment_id, p.first_name, p.last_name
       FROM memberships m JOIN people p ON p.id = m.person_id
       WHERE m.kind = 'prepaid' AND m.person_id <> m.payer_id AND m.square_payment_id IS NOT NULL`,
    )
    .all<{ square_payment_id: string; first_name: string; last_name: string }>()
  const out: Record<string, string> = {}
  for (const r of rows.results) out[`payment:${r.square_payment_id}`] = `${r.first_name} ${r.last_name}`.trim()
  return out
}

export default async function AdminDashboardPage() {
  const access = await checkAdminAccess()
  if (!access.ok) redirect('/admin/login?next=/admin/dashboard')

  let stats: MembershipStats | undefined
  let trainees: Record<string, string> = {}
  let loadError: string | undefined
  let fetchedAt: string | undefined
  try {
    const square = await getMembershipSquareData((await headers()).get('host'))
    fetchedAt = square.fetchedAt
    stats = computeMembershipStats(square.data)
    trainees = await loadPrepaidTrainees(getDb()).catch((err) => {
      console.error('Pre-paid trainee names failed to load', err)
      return {}
    })
  } catch (err) {
    console.error('Dashboard load failed', err)
    loadError = err instanceof Error ? err.message : 'Unknown error'
  }

  return (
    <section className="bg-zinc-950 py-12 min-h-screen">
      <div className="max-w-7xl mx-auto px-4">
        <AdminHeader title="Dashboard" current="/admin/dashboard" staff={access}>
          <div className="flex flex-col sm:items-end gap-1">
            <RefreshSquareButton fetchedAt={fetchedAt} />
            <p className="text-xs text-gray-500 sm:text-right max-w-xs">
              Subscriptions, invoices and website payments since {stats ? day(stats.since) : 'Sep 1, 2026'}.
            </p>
          </div>
        </AdminHeader>

        {loadError && (
          <div className="mb-4 rounded-lg border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">
            Couldn&apos;t load membership numbers from Square: {loadError}
          </div>
        )}
        {stats && <Dashboard stats={stats} trainees={trainees} />}
      </div>
    </section>
  )
}
