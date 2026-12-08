'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

/** Clears the few-minute cache of Square data and reloads the page with what Square has now. */
export default function RefreshSquareButton({ fetchedAt }: { fetchedAt?: string }) {
  const router = useRouter()
  const [clearing, setClearing] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  const [error, setError] = useState<string | null>(null)

  async function refresh() {
    setClearing(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/refresh-square', { method: 'POST' })
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Refresh failed')
      startRefresh(() => router.refresh())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh failed')
    } finally {
      setClearing(false)
    }
  }

  const busy = clearing || refreshing
  const asOf = fetchedAt
    ? new Date(fetchedAt).toLocaleTimeString('en-CA', { timeZone: 'America/Toronto', hour: 'numeric', minute: '2-digit' })
    : undefined
  return (
    <div className="flex flex-col sm:items-end gap-1">
      <button
        type="button"
        onClick={refresh}
        disabled={busy}
        className="text-sm font-semibold bg-teal-500 hover:bg-teal-400 disabled:opacity-50 text-black px-4 py-2 rounded-lg"
      >
        {busy ? 'Refreshing…' : 'Refresh from Square'}
      </button>
      <p className="text-xs text-gray-500">{asOf ? `Live from Square as of ${asOf} (kept for 5 minutes)` : 'Live from Square'}</p>
      {error && <p className="text-xs text-red-300">{error}</p>}
    </div>
  )
}
