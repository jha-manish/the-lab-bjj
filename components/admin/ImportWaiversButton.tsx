'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState, useTransition } from 'react'
import type { WaiverImportResult } from '@/lib/admin/waiver-import'

export default function ImportWaiversButton() {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [refreshing, startRefresh] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<WaiverImportResult | null>(null)

  async function upload(file: File) {
    setUploading(true)
    setError(null)
    setResult(null)
    try {
      const res = await fetch('/api/admin/import-waivers', {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv' },
        body: await file.text(),
      })
      const data = (await res.json()) as WaiverImportResult & { error?: string }
      if (!res.ok) throw new Error(data.error ?? 'Import failed')
      setResult(data)
      startRefresh(() => router.refresh())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setUploading(false)
      if (input.current) input.current.value = ''
    }
  }

  const busy = uploading || refreshing
  return (
    <div className="flex flex-col sm:items-end gap-1">
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) upload(file)
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={busy}
        className="text-sm font-semibold border border-teal-500/60 text-teal-300 hover:bg-teal-500/10 disabled:opacity-50 px-4 py-2 rounded-lg"
      >
        {uploading ? 'Importing…' : refreshing ? 'Refreshing…' : 'Import Google Form waivers (CSV)'}
      </button>
      {error && <p className="text-xs text-red-300 max-w-sm sm:text-right">{error}</p>}
      {result && (
        <div className="text-xs text-teal-300 max-w-sm sm:text-right space-y-1">
          <p>
            {result.rows} responses: {result.imported} waivers imported, {result.alreadyImported} already on file. Matched{' '}
            {result.peopleMatched} existing people, added {result.peopleAdded}.
          </p>
          {result.skipped.length > 0 && (
            <details className="text-amber-300">
              <summary className="cursor-pointer">{result.skipped.length} {result.skipped.length === 1 ? 'row' : 'rows'} skipped</summary>
              <ul className="mt-1 space-y-0.5">
                {result.skipped.map((s) => (
                  <li key={s.line}>
                    Row {s.line}: {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {result.nameMismatches.length > 0 && (
            <details className="text-amber-300">
              <summary className="cursor-pointer">
                {result.nameMismatches.length} added as{' '}
                {result.nameMismatches.length === 1 ? 'a new person' : 'new people'} (email already on file under another name)
              </summary>
              <ul className="mt-1 space-y-0.5">
                {result.nameMismatches.map((m) => (
                  <li key={m.line}>
                    Row {m.line}: {m.name}, {m.email} is on file as {m.existingName}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
