export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import { fetchSquareSubscriptionsById } from '@/lib/admin/square-members'
import { syncSquareSubscriptions } from '@/lib/admin/square-sync'
import { getDb, nowIso } from '@/lib/db'
import { isValidSquareSignature, subscriptionIdsFromEvent, type SquareEvent } from '@/lib/square-webhooks'

/**
 * Square webhook: keeps subscription memberships current without staff pressing
 * "Sync from Square". Every event is stored in square_events (deduplicated by
 * Square's event id). A non-2xx reply makes Square retry with the same event id.
 */
export async function POST(request: NextRequest) {
  const signatureKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY
  if (!signatureKey) {
    console.error('Square webhook received but SQUARE_WEBHOOK_SIGNATURE_KEY is not set')
    return NextResponse.json({ error: 'Not configured' }, { status: 503 })
  }

  const rawBody = await request.text()
  // Must be exactly the notification URL registered in Square.
  const notificationUrl = process.env.SQUARE_WEBHOOK_URL || request.nextUrl.href
  const valid = await isValidSquareSignature({
    rawBody,
    signature: request.headers.get('x-square-hmacsha256-signature'),
    notificationUrl,
    signatureKey,
  })
  if (!valid) {
    console.warn('Square webhook with a bad signature', { notificationUrl })
    return NextResponse.json({ error: 'Bad signature' }, { status: 401 })
  }

  let event: SquareEvent
  try {
    event = JSON.parse(rawBody) as SquareEvent
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  if (typeof event.event_id !== 'string' || typeof event.type !== 'string') {
    return NextResponse.json({ error: 'Not a Square event' }, { status: 400 })
  }

  const db = getDb()
  await db
    .prepare('INSERT OR IGNORE INTO square_events (event_id, type, payload, received_at) VALUES (?, ?, ?, ?)')
    .bind(event.event_id, event.type, rawBody, nowIso())
    .run()
  const stored = await db
    .prepare('SELECT processed_at FROM square_events WHERE event_id = ?')
    .bind(event.event_id)
    .first<{ processed_at: string | null }>()
  if (stored?.processed_at) return NextResponse.json({ ok: true, duplicate: true })

  try {
    const ids = subscriptionIdsFromEvent(event)
    if (ids.length > 0) {
      const square = await fetchSquareSubscriptionsById(ids)
      const result = await syncSquareSubscriptions(db, square)
      console.log(`Square webhook ${event.type} ${event.event_id}:`, result)
    }
    await db
      .prepare('UPDATE square_events SET processed_at = ?, error = NULL WHERE event_id = ?')
      .bind(nowIso(), event.event_id)
      .run()
    return NextResponse.json({ ok: true })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`Square webhook ${event.type} ${event.event_id} failed:`, err)
    await db
      .prepare('UPDATE square_events SET error = ? WHERE event_id = ?')
      .bind(message.slice(0, 1000), event.event_id)
      .run()
    // Square retries failed deliveries for up to 24 hours.
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 })
  }
}
