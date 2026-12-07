export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import { attemptLogin, createSession, SESSION_COOKIE, SESSION_DAYS } from '@/lib/admin/auth'
import { getDb } from '@/lib/db'

/** Staff sign-in: checks email + password and sets the session cookie. */
export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin')
  if (origin && origin !== request.nextUrl.origin) return NextResponse.json({ error: 'Bad origin' }, { status: 403 })

  let body: { email?: unknown; password?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  const email = typeof body.email === 'string' ? body.email.slice(0, 200) : ''
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : ''
  if (!email || !password) return NextResponse.json({ error: 'Please enter your email and password.' }, { status: 400 })

  const ipAddress = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null
  const db = getDb()
  const result = await attemptLogin(db, email, password, ipAddress)

  if (!result.ok) {
    if (result.reason === 'locked') {
      console.warn('Staff sign-in locked out', { email, ipAddress })
      return NextResponse.json(
        { error: `Too many attempts. Please wait ${result.retryAfterMinutes} minute${result.retryAfterMinutes === 1 ? '' : 's'} and try again.` },
        { status: 429 },
      )
    }
    console.warn('Staff sign-in failed', { email, ipAddress })
    return NextResponse.json({ error: 'That email and password don’t match.' }, { status: 401 })
  }

  const { token } = await createSession(db, result.staff.id, { ipAddress, userAgent: request.headers.get('user-agent') })
  console.log(`Staff sign-in: ${result.staff.email}`)
  const res = NextResponse.json({ ok: true })
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  })
  return res
}
