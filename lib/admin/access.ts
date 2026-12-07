// Staff-only access for /admin pages and /api/admin routes: a signed-in staff
// session (see lib/admin/auth.ts). Pages redirect to /admin/login when this
// fails; API routes answer 401.

import { cookies } from 'next/headers'
import { getSessionStaff, SESSION_COOKIE } from '@/lib/admin/auth'
import { getDb } from '@/lib/db'

export type AdminCheck = { ok: true; email: string; name: string; staffId: string } | { ok: false; reason: string }

export async function checkAdminAccess(): Promise<AdminCheck> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  if (!token) return { ok: false, reason: 'Not signed in' }
  const staff = await getSessionStaff(getDb(), token)
  if (!staff) return { ok: false, reason: 'Session expired or account disabled' }
  return { ok: true, email: staff.email, name: staff.name, staffId: staff.id }
}

/** Only same-site paths under /admin, so a crafted link can't bounce staff to another site after sign-in. */
export function safeAdminRedirect(next: string | null | undefined) {
  return next && /^\/admin(\/[A-Za-z0-9/_-]*)?(\?[^\s]*)?$/.test(next) && !next.startsWith('/admin/login') ? next : '/admin/dashboard'
}
