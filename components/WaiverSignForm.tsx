'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import WaiverFields, { EMPTY_WAIVER_FORM, formatPhoneInput, isWaiverReady, toWaiverPayload, useCurrentWaiver } from '@/components/WaiverFields'

const INPUT =
  'w-full bg-zinc-950 border border-white/10 rounded-lg px-4 py-2.5 text-white placeholder-gray-600 focus:outline-none focus:border-teal-500 transition-colors'

type Contact = { name: string; email: string; phone: string }
const EMPTY_CONTACT: Contact = { name: '', email: '', phone: '' }

export default function WaiverSignForm() {
  const [forChild, setForChild] = useState(false)
  const [contact, setContact] = useState<Contact>(EMPTY_CONTACT)
  const [waiverForm, setWaiverForm] = useState(EMPTY_WAIVER_FORM)
  const [website, setWebsite] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [signedFor, setSignedFor] = useState<string | null>(null)
  const { waiverText, loadError, load } = useCurrentWaiver()

  useEffect(() => load(), [load])

  const contactReady =
    contact.name.trim().split(/\s+/).length >= 2 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim()) &&
    contact.phone.replace(/\D/g, '').length >= 10
  const ready = !!waiverText && contactReady && isWaiverReady(waiverForm, { forChild, signerName: contact.name })

  async function submit() {
    if (!ready || !waiverText || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/waiver/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...contact, forChild, website, waiver: toWaiverPayload(waiverForm, waiverText, forChild) }),
      })
      const data = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) throw new Error(data.error ?? 'Something went wrong')
      setSignedFor(forChild ? waiverForm.childFirstName.trim() : contact.name.trim().split(' ')[0])
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setSubmitting(false)
    }
  }

  /** Keeps the parent's details and emergency contact for a sibling. */
  function signForAnotherChild() {
    setWaiverForm({ ...EMPTY_WAIVER_FORM, emergencyName: waiverForm.emergencyName, emergencyPhone: waiverForm.emergencyPhone })
    setSignedFor(null)
  }

  function startOver() {
    setForChild(false)
    setContact(EMPTY_CONTACT)
    setWaiverForm(EMPTY_WAIVER_FORM)
    setSignedFor(null)
  }

  if (signedFor) {
    return (
      <div className="bg-zinc-900 border border-white/10 rounded-xl p-8 text-center">
        <p className="text-5xl mb-4">✓</p>
        <h2 className="text-2xl font-black mb-2">Waiver signed for {signedFor}</h2>
        <p className="text-gray-400 mb-8">Thanks! You&apos;re all set to get on the mats.</p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          {forChild && (
            <button
              type="button"
              onClick={signForAnotherChild}
              className="bg-teal-500 hover:bg-teal-400 text-black font-black px-6 py-3 rounded-lg transition-colors"
            >
              Sign for another child
            </button>
          )}
          <button
            type="button"
            onClick={startOver}
            className="border border-white/20 hover:border-white/40 text-white font-semibold px-6 py-3 rounded-lg transition-colors"
          >
            Sign another waiver
          </button>
          <Link href="/book" className="text-teal-400 hover:text-teal-300 font-semibold px-6 py-3">
            Book a free trial →
          </Link>
        </div>
      </div>
    )
  }

  return (
    <form
      className="bg-zinc-900 border border-white/10 rounded-xl p-6 flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <fieldset>
        <legend className="text-sm font-black text-white mb-3">Who is this waiver for?</legend>
        <div className="grid grid-cols-2 gap-3" role="radiogroup">
          {[
            { value: false, label: 'Me', hint: '18 or older' },
            { value: true, label: 'My child', hint: 'Signed by a parent or guardian' },
          ].map((opt) => (
            <button
              key={opt.label}
              type="button"
              role="radio"
              aria-checked={forChild === opt.value}
              onClick={() => setForChild(opt.value)}
              className={`text-left rounded-lg border px-4 py-3 transition-colors ${
                forChild === opt.value ? 'border-teal-500 bg-teal-500/10' : 'border-white/10 hover:border-white/30'
              }`}
            >
              <span className="block font-black text-white">{opt.label}</span>
              <span className="block text-xs text-gray-400">{opt.hint}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="text-sm font-black text-white mb-3">{forChild ? 'Your details (parent or guardian)' : 'Your details'}</legend>
        <div>
          <label htmlFor="waiver-name" className="block text-sm font-semibold text-gray-300 mb-1.5">
            Full name
          </label>
          <input
            id="waiver-name"
            type="text"
            autoComplete="name"
            autoCapitalize="words"
            value={contact.name}
            onChange={(e) => setContact((c) => ({ ...c, name: e.target.value }))}
            placeholder="Jane Smith"
            className={INPUT}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="waiver-email" className="block text-sm font-semibold text-gray-300 mb-1.5">Email</label>
            <input
              id="waiver-email"
              type="email"
              autoComplete="email"
              value={contact.email}
              onChange={(e) => setContact((c) => ({ ...c, email: e.target.value }))}
              placeholder="jane@example.com"
              className={INPUT}
            />
          </div>
          <div>
            <label htmlFor="waiver-phone" className="block text-sm font-semibold text-gray-300 mb-1.5">Phone</label>
            <input
              id="waiver-phone"
              type="tel"
              autoComplete="tel"
              value={contact.phone}
              onChange={(e) => setContact((c) => ({ ...c, phone: formatPhoneInput(e.target.value) }))}
              placeholder="(226) 555-0100"
              className={INPUT}
            />
          </div>
        </div>
        {/* Honeypot: hidden from people, often filled by bots. */}
        <div className="hidden" aria-hidden="true">
          <label htmlFor="waiver-website">Website</label>
          <input id="waiver-website" type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </div>
      </fieldset>

      <WaiverFields
        value={waiverForm}
        onChange={setWaiverForm}
        forChild={forChild}
        signerName={contact.name}
        waiverText={waiverText}
        loadError={loadError}
        onSubmit={submit}
        idPrefix="standalone-waiver"
      />

      {error && <p className="text-sm text-red-300 bg-red-400/10 border border-red-400/30 rounded-lg px-4 py-3">{error}</p>}

      <button
        type="submit"
        disabled={!ready || submitting}
        className="w-full bg-teal-500 hover:bg-teal-400 disabled:opacity-50 disabled:cursor-not-allowed text-black font-black px-6 py-3 rounded-lg text-base transition-colors"
      >
        {submitting ? 'Saving…' : 'Sign waiver'}
      </button>
    </form>
  )
}
