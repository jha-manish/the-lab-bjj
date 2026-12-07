'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

export default function SyncSquareButton() {
  const router = useRouter()
  const [syncing, setSyncing] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function sync() {
    setSyncing(true)
    setMessage(null)
    try {
      const res = await fetch('/api/admin/sync-square', { method: 'POST' })
      const data = (await res.json()) as {
        error?: string
        subscriptions?: number
        invoiceMemberships?: number
        websiteMemberships?: number
        membershipsAdded?: number
        membershipsUpdated?: number
        peopleAdded?: number
      }
      if (!res.ok) throw new Error(data.error ?? 'Sync failed')
      setMessage({
        ok: true,
        text: `Checked ${data.subscriptions} subscriptions, ${data.invoiceMemberships} invoice memberships and ${data.websiteMemberships} website purchases: ${data.membershipsAdded} added, ${data.membershipsUpdated} updated, ${data.peopleAdded} new people.`,
      })
      startRefresh(() => router.refresh())
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'Sync failed' })
    } finally {
      setSyncing(false)
    }
  }

  const busy = syncing || refreshing
  return (
    <div className="flex flex-col sm:items-end gap-1">
      <button
        type="button"
        onClick={sync}
        disabled={busy}
        className="text-sm font-semibold bg-teal-500 hover:bg-teal-400 disabled:opacity-50 text-black px-4 py-2 rounded-lg"
      >
        {syncing ? 'Syncing…' : refreshing ? 'Refreshing…' : 'Sync from Square'}
      </button>
      {message && <p className={`text-xs ${message.ok ? 'text-teal-300' : 'text-red-300'}`}>{message.text}</p>}
    </div>
  )
}
