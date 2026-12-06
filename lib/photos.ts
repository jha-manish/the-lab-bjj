// Member photos: taken at membership sign-up, stored in D1, shown to staff on
// the member list. The browser resizes them to a small JPEG before upload.

import type { D1Database } from '@/lib/db'
import { WaiverValidationError } from '@/lib/waivers'

/** Upper bound for the decoded JPEG; the browser normally sends far less. */
export const MAX_PHOTO_BYTES = 400 * 1024

const DATA_URL_RE = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/

/**
 * Validates the `photo` field of a sign-up request (a JPEG data URL) and
 * returns its bytes. Throws WaiverValidationError with a message for the visitor.
 */
export function parseMemberPhoto(raw: unknown, forChild: boolean): Uint8Array {
  const missing = forChild ? "Please add a photo of your child so our coaches can recognise them." : 'Please add a photo of yourself so our coaches can recognise you.'
  if (typeof raw !== 'string' || !raw) throw new WaiverValidationError(missing)
  const match = DATA_URL_RE.exec(raw)
  if (!match) throw new WaiverValidationError('That photo didn’t come through. Please take or choose it again.')
  if (match[1].length > Math.ceil((MAX_PHOTO_BYTES * 4) / 3) + 4) {
    throw new WaiverValidationError('That photo is too large. Please take or choose it again.')
  }
  const binary = atob(match[1])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  // JPEG files start with FF D8 FF.
  if (bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new WaiverValidationError('That photo didn’t come through. Please take or choose it again.')
  }
  return bytes
}

/** Saves (or replaces) a person's photo. */
export async function saveMemberPhoto(db: D1Database, personId: string, bytes: Uint8Array, source: 'web' | 'front_desk' = 'web') {
  await db
    .prepare(
      `INSERT INTO member_photos (person_id, content_type, bytes, byte_size, source, created_at)
       VALUES (?, 'image/jpeg', ?, ?, ?, ?)
       ON CONFLICT (person_id) DO UPDATE SET
         content_type = excluded.content_type, bytes = excluded.bytes, byte_size = excluded.byte_size,
         source = excluded.source, created_at = excluded.created_at`,
    )
    .bind(personId, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), bytes.byteLength, source, new Date().toISOString())
    .run()
}

/** A person's photo as bytes, or null. D1 returns BLOBs as number arrays or ArrayBuffers depending on the runtime. */
export async function loadMemberPhoto(db: D1Database, personId: string): Promise<{ bytes: Uint8Array; contentType: string; createdAt: string } | null> {
  const row = await db
    .prepare('SELECT bytes, content_type, created_at FROM member_photos WHERE person_id = ?')
    .bind(personId)
    .first<{ bytes: number[] | ArrayBuffer | Uint8Array; content_type: string; created_at: string }>()
  if (!row) return null
  const bytes = row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes as ArrayBuffer | number[])
  return { bytes, contentType: row.content_type, createdAt: row.created_at }
}
