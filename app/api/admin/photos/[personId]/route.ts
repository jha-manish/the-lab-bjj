export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAccess } from '@/lib/admin/access'
import { getDb } from '@/lib/db'
import { loadMemberPhoto } from '@/lib/photos'

/** Staff-only: a member's photo. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ personId: string }> }) {
  const access = await checkAdminAccess()
  if (!access.ok) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })

  const { personId } = await params
  const photo = await loadMemberPhoto(getDb(), personId)
  if (!photo) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  return new NextResponse(photo.bytes.slice().buffer as ArrayBuffer, {
    headers: {
      'Content-Type': photo.contentType,
      // Personal data: only the staff member's own browser may cache it.
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
