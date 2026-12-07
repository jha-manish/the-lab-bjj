export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAccess } from '@/lib/admin/access'
import { computeMembershipStats, loadMembershipSquareData } from '@/lib/admin/membership-stats'
import { syncSquareBilledMemberships, syncSquareSubscriptions } from '@/lib/admin/square-sync'
import { getDb } from '@/lib/db'

/** Staff-only: copies every membership billed in Square (subscriptions, invoices, website payments) into the database. */
export async function POST(request: NextRequest) {
  const access = await checkAdminAccess()
  if (!access.ok) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })

  // Only accept the request from our own admin page.
  const origin = request.headers.get('origin')
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Bad origin' }, { status: 403 })
  }

  try {
    const db = getDb()
    const data = await loadMembershipSquareData()
    const subs = await syncSquareSubscriptions(db, data.subscriptions, data.today)
    const billed = await syncSquareBilledMemberships(db, computeMembershipStats(data).arrangements, data.customers)
    const result = {
      subscriptions: subs.subscriptions,
      invoiceMemberships: billed.invoiceMemberships,
      websiteMemberships: billed.websiteMemberships,
      membershipsAdded: subs.membershipsAdded + billed.membershipsAdded,
      membershipsUpdated: subs.membershipsUpdated + billed.membershipsUpdated,
      peopleAdded: subs.peopleAdded + billed.peopleAdded,
      peopleLinked: subs.peopleLinked + billed.peopleLinked,
      skipped: billed.skipped,
    }
    console.log(`Square sync by ${access.email}:`, result)
    return NextResponse.json(result)
  } catch (err) {
    console.error('Square sync failed:', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Sync failed' }, { status: 500 })
  }
}
