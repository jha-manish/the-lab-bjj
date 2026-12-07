import Link from 'next/link'
import type { ReactNode } from 'react'
import SignOutButton from '@/components/admin/SignOutButton'

const TABS = [
  { href: '/admin/dashboard', label: 'Dashboard' },
  { href: '/admin/members', label: 'Members' },
] as const

export default function AdminHeader({
  title,
  current,
  staff,
  children,
}: {
  title: string
  current: (typeof TABS)[number]['href']
  staff: { name: string; email: string }
  /** Buttons shown on the right. */
  children?: ReactNode
}) {
  return (
    <div className="mb-8">
      <nav className="flex gap-1 mb-6 border-b border-white/10" aria-label="Staff pages">
        {TABS.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={tab.href === current ? 'page' : undefined}
            className={`px-4 py-2 text-sm font-semibold -mb-px border-b-2 transition-colors ${
              tab.href === current ? 'border-teal-400 text-white' : 'border-transparent text-gray-400 hover:text-white'
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-teal-400 font-semibold tracking-widest text-xs uppercase mb-2">Staff only</p>
          <h1 className="text-4xl font-black">{title}</h1>
          <p className="text-xs text-gray-500 mt-2">
            Signed in as {staff.name} ({staff.email}) · <SignOutButton />
          </p>
        </div>
        {children && <div className="flex flex-col sm:items-end gap-3">{children}</div>}
      </div>
    </div>
  )
}
