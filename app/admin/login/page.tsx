import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import StaffLoginForm from '@/components/admin/StaffLoginForm'
import { checkAdminAccess, safeAdminRedirect } from '@/lib/admin/access'

export const runtime = 'edge'
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Staff sign in',
  robots: { index: false, follow: false },
}

export default async function StaffLoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeAdminRedirect((await searchParams).next)
  const access = await checkAdminAccess().catch(() => ({ ok: false as const }))
  if (access.ok) redirect(next)

  return (
    <section className="bg-zinc-950 py-20 min-h-[70vh]">
      <div className="max-w-sm mx-auto px-4">
        <p className="text-teal-400 font-semibold tracking-widest text-xs uppercase mb-2">Staff only</p>
        <h1 className="text-4xl font-black mb-8">Sign in</h1>
        <StaffLoginForm next={next} />
        <p className="text-xs text-gray-500 mt-6">Forgot your password? Ask the gym owner to reset it.</p>
      </div>
    </section>
  )
}
