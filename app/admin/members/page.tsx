import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import MembersTable from '@/components/admin/MembersTable'
import ImportWaiversButton from '@/components/admin/ImportWaiversButton'
import RefreshSquareButton from '@/components/admin/RefreshSquareButton'
import { checkAdminAccess } from '@/lib/admin/access'
import { hasImportedFormWaivers, loadMembers, type Member } from '@/lib/admin/members'
import { computeMembershipStats } from '@/lib/admin/membership-stats'
import { getMembershipSquareData } from '@/lib/admin/square-cache'
import { getDb } from '@/lib/db'

export const runtime = 'edge'
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Members',
  robots: { index: false, follow: false },
}

export default async function AdminMembersPage() {
  const access = await checkAdminAccess()
  if (!access.ok) redirect('/admin/login?next=/admin/members')

  let members: Member[] = []
  let fetchedAt: string | undefined
  let formWaiversImported = false
  let loadError: string | undefined
  let squareError: string | undefined
  try {
    const db = getDb()
    const [square, imported] = await Promise.all([
      getMembershipSquareData((await headers()).get('host')).catch((err: unknown) => {
        // Still show people, waivers and photos when Square doesn't answer.
        console.error('Square read failed', err)
        squareError = err instanceof Error ? err.message : 'Unknown error'
        return undefined
      }),
      hasImportedFormWaivers(db),
    ])
    fetchedAt = square?.fetchedAt
    formWaiversImported = imported
    members = square
      ? await loadMembers(db, computeMembershipStats(square.data).arrangements, square.data.customers, square.data.today)
      : await loadMembers(db, [], new Map())
  } catch (err) {
    console.error('Member list load failed', err)
    loadError = err instanceof Error ? err.message : 'Unknown error'
  }

  return (
    <section className="bg-zinc-950 py-12 min-h-screen">
      <div className="max-w-7xl mx-auto px-4">
        <AdminHeader title="Members" current="/admin/members" staff={access}>
          <RefreshSquareButton fetchedAt={fetchedAt} />
          <ImportWaiversButton />
        </AdminHeader>

        {loadError && (
          <div className="mb-4 rounded-lg border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">
            Couldn&apos;t load members from the database: {loadError}
          </div>
        )}
        {squareError && (
          <div className="mb-4 rounded-lg border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">
            Couldn&apos;t reach Square, so memberships aren&apos;t shown below (people, waivers and photos are): {squareError}. Try
            Refresh from Square in a minute.
          </div>
        )}
        {!loadError && !formWaiversImported && (
          <div className="mb-4 rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
            Waivers signed on the old Google Form aren&apos;t imported yet, so older members show as missing a waiver. Open the
            form&apos;s responses sheet, choose <strong>File → Download → Comma-separated values (.csv)</strong>, then use{' '}
            <strong>Import Google Form waivers</strong>. Importing the same file again is safe.
          </div>
        )}

        <MembersTable members={members} />
      </div>
    </section>
  )
}
