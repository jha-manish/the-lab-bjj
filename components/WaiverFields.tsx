'use client'

// The waiver step shared by trial bookings and membership sign-ups: who's
// training (for kids), emergency contact, the waiver text, agreement and a
// typed signature. The parent component owns the state and the submit button.

import { useCallback, useState } from 'react'

export interface WaiverFormState {
  childFirstName: string
  childLastName: string
  childDob: string
  emergencyName: string
  emergencyPhone: string
  signature: string
  agreed: boolean
}

export interface WaiverText {
  id: number
  label: string
  body: string
}

export const EMPTY_WAIVER_FORM: WaiverFormState = {
  childFirstName: '',
  childLastName: '',
  childDob: '',
  emergencyName: '',
  emergencyPhone: '',
  signature: '',
  agreed: false,
}

export function sameName(a: string, b: string) {
  const norm = (v: string) => v.trim().replace(/\s+/g, ' ').toLowerCase()
  return norm(a) !== '' && norm(a) === norm(b)
}

export function formatPhoneInput(value: string) {
  const digits = value.replace(/\D/g, '').replace(/^1(?=\d{10})/, '').slice(0, 10)
  const areaCode = digits.slice(0, 3)
  const prefix = digits.slice(3, 6)
  const lineNumber = digits.slice(6, 10)

  if (digits.length <= 3) return areaCode ? `(${areaCode}` : ''
  if (digits.length <= 6) return `(${areaCode}) ${prefix}`
  return `(${areaCode}) ${prefix}-${lineNumber}`
}

export function isWaiverReady(w: WaiverFormState, opts: { forChild: boolean; signerName: string }) {
  return (
    w.agreed &&
    sameName(w.signature, opts.signerName) &&
    w.emergencyName.trim() !== '' &&
    w.emergencyPhone.replace(/\D/g, '').length >= 10 &&
    (!opts.forChild || (w.childFirstName.trim() !== '' && w.childLastName.trim() !== '' && w.childDob !== ''))
  )
}

/** The `waiver` object the booking and subscription APIs expect. */
export function toWaiverPayload(w: WaiverFormState, waiverText: WaiverText, forChild: boolean) {
  return {
    waiverVersionId: waiverText.id,
    child: forChild ? { firstName: w.childFirstName, lastName: w.childLastName, dateOfBirth: w.childDob } : undefined,
    emergencyContactName: w.emergencyName,
    emergencyContactPhone: w.emergencyPhone,
    signatureName: w.signature,
    agreed: w.agreed,
  }
}

/** Loads the current waiver text on first call to `load()`. */
export function useCurrentWaiver() {
  const [waiverText, setWaiverText] = useState<WaiverText | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(() => {
    if (waiverText) return
    setLoadError(null)
    fetch('/api/waiver/current')
      .then(r => r.json())
      .then((data: { id?: number; label?: string; body?: string; error?: string }) => {
        if (!data.id || !data.body) throw new Error(data.error ?? 'Could not load the waiver')
        setWaiverText({ id: data.id, label: data.label ?? '', body: data.body })
      })
      .catch(() => setLoadError('We couldn’t load the waiver. Please refresh the page and try again.'))
  }, [waiverText])

  return { waiverText, loadError, load }
}

function todayInToronto() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date())
}

const INPUT =
  'w-full bg-zinc-950 border border-white/10 rounded-lg px-4 py-2.5 text-white placeholder-gray-600 focus:outline-none focus:border-teal-500 transition-colors'

export default function WaiverFields({
  value,
  onChange,
  forChild,
  signerName,
  waiverText,
  loadError,
  onSubmit,
  idPrefix = 'waiver',
}: {
  value: WaiverFormState
  onChange: (next: WaiverFormState) => void
  forChild: boolean
  /** The name the signer entered earlier; the typed signature must match it. */
  signerName: string
  waiverText: WaiverText | null
  loadError: string | null
  /** Called when Enter is pressed in the signature field. */
  onSubmit?: () => void
  idPrefix?: string
}) {
  const set = (patch: Partial<WaiverFormState>) => onChange({ ...value, ...patch })
  const id = (name: string) => `${idPrefix}-${name}`
  const signatureMatches = sameName(value.signature, signerName)

  return (
    <div className="flex flex-col gap-5">
      {forChild && (
        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-black text-white mb-2">Who&apos;s training?</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={id('child-first')} className="block text-sm font-semibold text-gray-300 mb-1.5">Child&apos;s first name</label>
              <input
                id={id('child-first')}
                type="text"
                autoCapitalize="words"
                value={value.childFirstName}
                onChange={e => set({ childFirstName: e.target.value })}
                className={INPUT}
              />
            </div>
            <div>
              <label htmlFor={id('child-last')} className="block text-sm font-semibold text-gray-300 mb-1.5">Child&apos;s last name</label>
              <input
                id={id('child-last')}
                type="text"
                autoCapitalize="words"
                value={value.childLastName}
                onChange={e => set({ childLastName: e.target.value })}
                className={INPUT}
              />
            </div>
          </div>
          <div>
            <label htmlFor={id('child-dob')} className="block text-sm font-semibold text-gray-300 mb-1.5">Child&apos;s date of birth</label>
            <input
              id={id('child-dob')}
              type="date"
              value={value.childDob}
              max={todayInToronto()}
              onChange={e => set({ childDob: e.target.value })}
              className={`${INPUT} sm:w-60 [color-scheme:dark]`}
            />
          </div>
          <p className="text-xs text-gray-500">You&apos;re signing on your child&apos;s behalf as their parent or guardian.</p>
        </fieldset>
      )}

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-black text-white mb-2">Emergency contact</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor={id('ec-name')} className="block text-sm font-semibold text-gray-300 mb-1.5">Name</label>
            <input
              id={id('ec-name')}
              type="text"
              autoCapitalize="words"
              value={value.emergencyName}
              onChange={e => set({ emergencyName: e.target.value })}
              className={INPUT}
            />
          </div>
          <div>
            <label htmlFor={id('ec-phone')} className="block text-sm font-semibold text-gray-300 mb-1.5">Phone</label>
            <input
              id={id('ec-phone')}
              type="tel"
              inputMode="tel"
              placeholder="(226) 555-0100"
              value={value.emergencyPhone}
              onChange={e => set({ emergencyPhone: formatPhoneInput(e.target.value) })}
              className={INPUT}
            />
          </div>
        </div>
      </fieldset>

      <div>
        <p className="text-sm font-black text-white mb-2">Waiver</p>
        {loadError && <p className="text-red-400 text-sm bg-red-400/10 border border-red-400/20 rounded-lg px-3 py-2">{loadError}</p>}
        {!waiverText && !loadError && <p className="text-gray-500 text-sm">Loading waiver…</p>}
        {waiverText && (
          <div
            tabIndex={0}
            aria-label="Waiver text"
            className="h-64 overflow-y-auto bg-zinc-950 border border-white/10 rounded-lg px-4 py-3 text-xs leading-relaxed text-gray-300 whitespace-pre-wrap focus:outline-none focus:border-teal-500"
          >
            {waiverText.body}
          </div>
        )}
      </div>

      <label className="flex items-start gap-3 text-sm text-gray-300 cursor-pointer">
        <input
          type="checkbox"
          checked={value.agreed}
          onChange={e => set({ agreed: e.target.checked })}
          className="mt-0.5 w-4 h-4 accent-teal-500 shrink-0"
        />
        <span>
          I have read and agree to the waiver above{forChild ? ' on behalf of my child' : ''}, including the release of
          liability, assumption of risk and all acknowledgements.
        </span>
      </label>

      <div>
        <label htmlFor={id('signature')} className="block text-sm font-semibold text-gray-300 mb-1.5">
          Type your full name to sign
        </label>
        <input
          id={id('signature')}
          type="text"
          autoCapitalize="words"
          autoComplete="off"
          placeholder={signerName}
          value={value.signature}
          onChange={e => set({ signature: e.target.value })}
          onKeyDown={e => {
            if (e.key === 'Enter' && onSubmit) {
              e.preventDefault()
              onSubmit()
            }
          }}
          className="w-full bg-zinc-950 border border-white/10 rounded-lg px-4 py-2.5 text-white font-semibold italic placeholder-gray-700 focus:outline-none focus:border-teal-500 transition-colors"
        />
        {value.signature.trim() !== '' && !signatureMatches && (
          <p className="text-xs text-amber-300 mt-1.5">Must match the name you entered: {signerName}</p>
        )}
      </div>
    </div>
  )
}
