import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import AdminHeader from '@/components/admin/AdminHeader'
import { checkAdminAccess } from '@/lib/admin/access'
import { computeMembershipStats, loadMembershipSquareData, type Arrangement, type MembershipStats } from '@/lib/admin/membership-stats'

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

function PeopleTable({ rows, today, kind }: { rows: Arrangement[]; today: string; kind: 'prepaid' | 'ending' | 'overdue' | 'ended' }) {
  return (
    <table className="w-full">
      <thead>
        <tr>
          <th className={th}>Name</th>
          <th className={th}>Plan</th>
          <th className={th}>Billed by</th>
          {kind === 'prepaid' && (
            <>
              <th className={thNum}>Months</th>
              <th className={th}>Paid on</th>
              <th className={thNum}>Paid</th>
            </>
          )}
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
          {kind === 'prepaid' && <th className={th}>Renews</th>}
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
              {kind === 'prepaid' && (
                <>
                  <td className={tdNum}>{a.months}</td>
                  <td className={td}>{day(a.startDate)}</td>
                  <td className={tdNum}>{a.paidCents > 0 ? money(a.paidCents) : '—'}</td>
                </>
              )}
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
              {kind === 'prepaid' && <td className={`${td} text-gray-400`}>{a.renews && a.nextInvoiceDate ? `Invoice ${day(a.nextInvoiceDate)}` : 'No'}</td>}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function Dashboard({ stats }: { stats: MembershipStats }) {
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
        title={`Pre-paid members (${stats.prepaid.length})`}
        note="Paid for 3, 6 or 12 months up front, on a Square invoice or on the website. Website purchases don't record the length, so it's worked out from the price paid."
      >
        <PeopleTable rows={stats.prepaid} today={stats.today} kind="prepaid" />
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

export default async function AdminDashboardPage() {
  const access = await checkAdminAccess()
  if (!access.ok) redirect('/admin/login?next=/admin/dashboard')

  let stats: MembershipStats | undefined
  let loadError: string | undefined
  try {
    stats = computeMembershipStats(await loadMembershipSquareData())
  } catch (err) {
    console.error('Dashboard load failed', err)
    loadError = err instanceof Error ? err.message : 'Unknown error'
  }

  return (
    <section className="bg-zinc-950 py-12 min-h-screen">
      <div className="max-w-7xl mx-auto px-4">
        <AdminHeader title="Dashboard" current="/admin/dashboard" staff={access}>
          <p className="text-xs text-gray-500 sm:text-right max-w-xs">
            Live from Square: subscriptions, invoices and website payments since {stats ? day(stats.since) : 'Sep 1, 2026'}. Reload for the latest.
          </p>
        </AdminHeader>

        {loadError && (
          <div className="mb-4 rounded-lg border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">
            Couldn&apos;t load membership numbers from Square: {loadError}
          </div>
        )}
        {stats && <Dashboard stats={stats} />}
      </div>
    </section>
  )
}
