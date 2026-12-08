export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAccess } from '@/lib/admin/access'
import { clearMembershipSquareCache } from '@/lib/admin/square-cache'

/** Staff-only: drops the few-minute cache of Square data so the next page load reads Square. */
export async function POST(request: NextRequest) {
  const access = await checkAdminAccess()
  if (!access.ok) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })

  // Only accept the request from our own admin pages.
  const origin = request.headers.get('origin')
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Bad origin' }, { status: 403 })
  }

  await clearMembershipSquareCache(request.nextUrl.host)
  return NextResponse.json({ ok: true })
}
