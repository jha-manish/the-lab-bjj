export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import { checkAdminAccess } from '@/lib/admin/access'
import { importFormWaivers } from '@/lib/admin/waiver-import'
import { getDb } from '@/lib/db'

const MAX_BYTES = 5 * 1024 * 1024

/** Staff-only: imports a CSV export of the old Google Form waiver responses. */
export async function POST(request: NextRequest) {
  const access = await checkAdminAccess()
  if (!access.ok) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })

  const origin = request.headers.get('origin')
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Bad origin' }, { status: 403 })
  }

  const csv = await request.text()
  if (!csv.trim()) return NextResponse.json({ error: 'The file is empty.' }, { status: 400 })
  if (csv.length > MAX_BYTES) return NextResponse.json({ error: 'The file is too large (5 MB max).' }, { status: 400 })

  let result
  try {
    result = await importFormWaivers(getDb(), csv)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Import failed'
    // Problems with the file itself are the uploader's to fix; anything else is ours.
    const isFileProblem = /doesn’t look like|is empty/.test(message)
    if (!isFileProblem) console.error('Waiver import failed:', err)
    return NextResponse.json({ error: message }, { status: isFileProblem ? 400 : 500 })
  }
  console.log(`Waiver import by ${access.email}:`, {
    rows: result.rows,
    imported: result.imported,
    alreadyImported: result.alreadyImported,
    peopleMatched: result.peopleMatched,
    peopleAdded: result.peopleAdded,
    skipped: result.skipped.length,
    nameMismatches: result.nameMismatches.length,
  })
  return NextResponse.json(result)
}
