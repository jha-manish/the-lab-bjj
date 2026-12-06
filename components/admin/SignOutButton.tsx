'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

export default function SignOutButton() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function signOut() {
    setBusy(true)
    try {
      await fetch('/api/admin/logout', { method: 'POST' })
    } finally {
      router.replace('/admin/login')
      router.refresh()
    }
  }

  return (
    <button type="button" onClick={signOut} disabled={busy} className="text-xs text-teal-400 hover:text-teal-300 disabled:opacity-50">
      {busy ? 'Signing out…' : 'Sign out'}
    </button>
  )
}
