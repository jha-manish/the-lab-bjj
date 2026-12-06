'use client'

// Photo of whoever trains, taken at membership sign-up so coaches can recognise
// them at check-in. The image is resized in the browser to a small JPEG
// (longest side 640px) before it's sent, so uploads stay around 30–80 KB.

import { useRef, useState } from 'react'

const MAX_SIDE = 640
const QUALITY = 0.82

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('unreadable'))
    }
    img.src = url
  })
}

/** Resizes to a JPEG data URL. Browsers apply the photo's EXIF rotation when drawing. */
export async function photoToJpegDataUrl(file: File): Promise<string> {
  const img = await loadImage(file)
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no canvas')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', QUALITY)
}

export default function MemberPhotoField({
  value,
  onChange,
  forChild,
  childName,
  idPrefix = 'member-photo',
}: {
  /** JPEG data URL, or null when none yet. */
  value: string | null
  onChange: (next: string | null) => void
  forChild: boolean
  childName?: string
  idPrefix?: string
}) {
  const cameraInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)

  const who = forChild ? (childName?.trim() ? childName.trim() : 'your child') : 'you'
  const heading = forChild ? `Photo of ${childName?.trim() || 'your child'}` : 'Your photo'

  async function handleFile(file: File | undefined) {
    if (!file) return
    setError(null)
    setWorking(true)
    try {
      onChange(await photoToJpegDataUrl(file))
    } catch {
      setError('We couldn’t read that photo. Please try another one, or take a new photo.')
    } finally {
      setWorking(false)
      if (cameraInput.current) cameraInput.current.value = ''
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const button =
    'text-sm font-semibold border border-white/15 hover:border-white/35 text-white px-4 py-2 rounded-lg transition-colors disabled:opacity-50'

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-black text-white mb-1">{heading}</legend>
      <p className="text-xs text-gray-400 -mt-1">
        A clear photo of {who === 'you' ? 'your' : `${who}'s`} face, so our coaches can recognise {forChild ? 'them' : 'you'} at check-in. Only
        gym staff see it.
      </p>

      <div className="flex items-center gap-4">
        <div className="w-24 h-24 shrink-0 rounded-xl overflow-hidden border border-white/10 bg-zinc-950 flex items-center justify-center">
          {value ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local data URL; next/image adds nothing here
            <img src={value} alt={heading} className="w-full h-full object-cover" />
          ) : (
            <span className="text-3xl text-gray-700" aria-hidden="true">
              👤
            </span>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={working} onClick={() => cameraInput.current?.click()}>
              {value ? 'Retake photo' : 'Take a photo'}
            </button>
            <button type="button" className={button} disabled={working} onClick={() => fileInput.current?.click()}>
              Choose from library
            </button>
          </div>
          {working && <p className="text-xs text-gray-400">Preparing photo…</p>}
          {value && !working && <p className="text-xs text-teal-300">✓ Photo added</p>}
        </div>
      </div>
      {error && <p className="text-xs text-red-300">{error}</p>}

      {/* capture="user" opens the front camera on phones; on computers it acts like a normal file picker. */}
      <input
        id={`${idPrefix}-camera`}
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="user"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
      <input
        id={`${idPrefix}-file`}
        ref={fileInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
    </fieldset>
  )
}
