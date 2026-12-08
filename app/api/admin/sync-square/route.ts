export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAccess } from '@/lib/admin/access'
import { runFullSquareSync } from '@/lib/admin/square-sync'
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
    const result = await runFullSquareSync(getDb())
    if (result === 'busy') {
      return NextResponse.json({ error: 'A sync from Square is already running. Try again in a minute.' }, { status: 409 })
    }
    console.log(`Square sync by ${access.email}:`, result)
    return NextResponse.json(result)
  } catch (err) {
    console.error('Square sync failed:', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Sync failed' }, { status: 500 })
  }
}
