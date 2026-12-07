export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { parseWaiverSubmission, recordWaiver, WaiverValidationError } from '@/lib/waivers'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Signs the waiver on its own (the /waiver page), for people who join at the
 * front desk or already train. Trial bookings and membership sign-ups collect
 * the waiver in their own flows.
 */
export async function POST(request: NextRequest) {
  let body: { name?: unknown; email?: unknown; phone?: unknown; forChild?: unknown; waiver?: unknown; website?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }

  // Honeypot: a hidden field people never see. Bots that fill it get a quiet "success".
  if (typeof body.website === 'string' && body.website.trim()) return NextResponse.json({ ok: true })

  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ').slice(0, 200) : ''
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 200) : ''
  const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 40) : ''
  if (name.split(' ').length < 2) return NextResponse.json({ error: 'Please enter your first and last name.' }, { status: 400 })
  if (!EMAIL_RE.test(email)) return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 })
  if (phone.replace(/\D/g, '').length < 10) return NextResponse.json({ error: 'Please enter a valid phone number.' }, { status: 400 })

  try {
    const waiver = parseWaiverSubmission(body.waiver, { requireChild: body.forChild === true, bookerName: name })
    await recordWaiver(getDb(), {
      booker: { name, email, phone },
      waiver,
      ipAddress: request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
      userAgent: request.headers.get('user-agent'),
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof WaiverValidationError) return NextResponse.json({ error: err.message }, { status: 400 })
    console.error('Standalone waiver save failed:', err)
    return NextResponse.json({ error: 'We couldn’t save your waiver. Please try again in a moment, or ask at the front desk.' }, { status: 500 })
  }
}
