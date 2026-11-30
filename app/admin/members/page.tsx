import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import MembersTable from '@/components/admin/MembersTable'
import { checkAdminAccess } from '@/lib/admin/access'
import { fetchFormResponses } from '@/lib/admin/form-responses'
import { buildMemberList } from '@/lib/admin/members'
import { fetchSquareMembers, type SquareMembersData } from '@/lib/admin/square-members'

export const runtime = 'edge'
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Members',
  robots: { index: false, follow: false },
}

async function loadSquare(): Promise<{ data?: SquareMembersData; error?: string }> {
  try {
    return { data: await fetchSquareMembers() }
  } catch (err) {
    console.error('Square members fetch failed', err)
    return { error: err instanceof Error ? err.message : 'Unknown error' }
  }
}

export default async function AdminMembersPage() {
  const access = await checkAdminAccess()
  if (!access.ok) {
    // Don't reveal that an admin area exists.
    console.warn('Admin access refused:', access.reason)
    notFound()
  }

  const [square, form] = await Promise.all([loadSquare(), fetchFormResponses()])
  const members = buildMemberList(square.data, form.status === 'ok' ? form.responses : undefined)

  const warnings: string[] = []
  if (square.error) warnings.push(`Couldn't load Square subscriptions: ${square.error}`)
  if (form.status === 'not-configured') {
    warnings.push('Waiver form responses aren’t connected yet, so waiver and emergency-contact columns are empty. See README → Admin member list.')
  } else if (form.status === 'error') {
    warnings.push(`Couldn't load waiver form responses: ${form.message}`)
  }

  return (
    <section className="bg-zinc-950 py-12 min-h-screen">
      <div className="max-w-7xl mx-auto px-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-8">
          <div>
            <p className="text-teal-400 font-semibold tracking-widest text-xs uppercase mb-2">Staff only</p>
            <h1 className="text-4xl font-black">Members</h1>
          </div>
          <p className="text-xs text-gray-500">
            Signed in as {access.email} · Loaded{' '}
            {new Date().toLocaleString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        </div>

        {warnings.map((w) => (
          <div key={w} className="mb-4 rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
            {w}
          </div>
        ))}

        <MembersTable members={members} />
      </div>
    </section>
  )
}
