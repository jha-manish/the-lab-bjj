export const runtime = 'edge'

import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { getCurrentWaiver } from '@/lib/waivers'

/** The waiver text visitors sign, straight from the database. */
export async function GET() {
  try {
    const waiver = await getCurrentWaiver(getDb())
    if (!waiver) return NextResponse.json({ error: 'No waiver available' }, { status: 503 })
    return NextResponse.json(waiver, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('Current waiver fetch failed:', err)
    return NextResponse.json({ error: 'Could not load the waiver' }, { status: 500 })
  }
}
