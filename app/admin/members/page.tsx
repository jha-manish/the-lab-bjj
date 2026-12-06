import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import MembersTable from '@/components/admin/MembersTable'
import ImportWaiversButton from '@/components/admin/ImportWaiversButton'
import SignOutButton from '@/components/admin/SignOutButton'
import SyncSquareButton from '@/components/admin/SyncSquareButton'
import { checkAdminAccess } from '@/lib/admin/access'
import { hasImportedFormWaivers, loadMembers, type Member } from '@/lib/admin/members'
import { lastSquareSync } from '@/lib/admin/square-sync'
import { getDb } from '@/lib/db'

export const runtime = 'edge'
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Members',
  robots: { index: false, follow: false },
}

function formatTimestamp(iso: string) {
  return new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short' })
}

export default async function AdminMembersPage() {
  const access = await checkAdminAccess()
  if (!access.ok) redirect('/admin/login?next=/admin/members')

  let members: Member[] = []
  let lastSync: string | null = null
  let formWaiversImported = false
  let loadError: string | undefined
  try {
    const db = getDb()
    ;[members, lastSync, formWaiversImported] = await Promise.all([loadMembers(db), lastSquareSync(db), hasImportedFormWaivers(db)])
  } catch (err) {
    console.error('Member list load failed', err)
    loadError = err instanceof Error ? err.message : 'Unknown error'
  }

  return (
    <section className="bg-zinc-950 py-12 min-h-screen">
      <div className="max-w-7xl mx-auto px-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <p className="text-teal-400 font-semibold tracking-widest text-xs uppercase mb-2">Staff only</p>
            <h1 className="text-4xl font-black">Members</h1>
            <p className="text-xs text-gray-500 mt-2">
              Signed in as {access.name} ({access.email}) · <SignOutButton />
            </p>
          </div>
          <div className="flex flex-col sm:items-end gap-3">
            <div className="flex flex-col sm:items-end gap-1">
              <SyncSquareButton />
              <p className="text-xs text-gray-500">
                {lastSync ? `Square subscriptions last checked ${formatTimestamp(lastSync)}` : 'Square subscriptions not synced yet'}
              </p>
            </div>
            <ImportWaiversButton />
          </div>
        </div>

        {loadError && (
          <div className="mb-4 rounded-lg border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">
            Couldn&apos;t load members from the database: {loadError}
          </div>
        )}
        {!loadError && !lastSync && (
          <div className="mb-4 rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
            Square subscribers aren&apos;t in the database yet. Press <strong>Sync from Square</strong> to add them.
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
