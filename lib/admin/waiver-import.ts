// Imports waivers signed on the old Google Form (THE JIU-JITSU LAB WAIVER) from
// a CSV export of its responses sheet, so existing members have a waiver on file.
//
// Each response becomes a `waivers` row (source 'google_form_import') against
// the Google Form waiver version. Matching a response to a person:
//   1. an adult with the same email and the same first or last name, else
//   2. someone already created from an earlier row of this import with the same
//      email and name, else
//   3. a new person.
// Contact details are only filled in where blank, never overwritten. A response
// already imported (same person and timestamp) is skipped, so re-uploading the
// same or a newer export is safe.

import type { D1Database, D1PreparedStatement } from '@/lib/db'
import { normalizeName, splitName } from '@/lib/waivers'

export const GOOGLE_FORM_WAIVER_LABEL = '2026-11 (Google Form)'

export interface FormWaiverRow {
  line: number
  signedAt: string
  email?: string
  name: string
  phone?: string
  emergencyContact?: string
  emergencyPhone?: string
}

export interface WaiverImportResult {
  rows: number
  imported: number
  alreadyImported: number
  peopleMatched: number
  peopleAdded: number
  skipped: { line: number; reason: string }[]
  /** Same email as someone on file but a different name, so imported as a new person. */
  nameMismatches: { line: number; name: string; existingName: string; email: string }[]
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const s = text.replace(/^﻿/, '')

  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((v) => v.trim()))
}

/** Offset of America/Toronto from UTC, in minutes, at the given UTC instant. */
function torontoOffsetMinutes(utcMs: number) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Toronto',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(utcMs))
      .map((p) => [p.type, p.value]),
  )
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second)
  return Math.round((asUtc - utcMs) / 60000)
}

/**
 * Google Sheets timestamps are wall-clock time in the sheet's time zone (Toronto).
 * Accepts "11/30/2026 14:23:05", "11/30/2026 2:23:05 PM" and "2026-11-30 14:23:05".
 */
export function parseFormTimestamp(value: string): string | null {
  const v = value.trim()
  let y: number, mo: number, d: number
  let rest: string
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s*(.*)$/.exec(v)
  const iso = /^(\d{4})-(\d{2})-(\d{2})[ T]?(.*)$/.exec(v)
  if (us) {
    ;[mo, d, y] = [+us[1], +us[2], +us[3]]
    rest = us[4]
  } else if (iso) {
    ;[y, mo, d] = [+iso[1], +iso[2], +iso[3]]
    rest = iso[4]
  } else return null

  const t = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(rest.trim())
  if (rest.trim() && !t) return null
  let h = t ? +t[1] : 0
  const mi = t ? +t[2] : 0
  const sec = t?.[3] ? +t[3] : 0
  const ampm = t?.[4]?.toLowerCase()
  if (ampm === 'pm' && h < 12) h += 12
  if (ampm === 'am' && h === 12) h = 0
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return null

  const wall = Date.UTC(y, mo - 1, d, h, mi, sec)
  // Two passes handle the hour around a daylight-saving change.
  let utc = wall - torontoOffsetMinutes(wall) * 60000
  utc = wall - torontoOffsetMinutes(utc) * 60000
  return new Date(utc).toISOString()
}

function findColumn(headers: string[], ...patterns: RegExp[]) {
  for (const p of patterns) {
    const i = headers.findIndex((h) => p.test(h.trim()))
    if (i >= 0) return i
  }
  return -1
}

/** Throws with a message for staff if the file isn't the waiver responses export. */
export function parseFormWaiverCsv(text: string): { rows: FormWaiverRow[]; skipped: WaiverImportResult['skipped'] } {
  const table = parseCsv(text)
  if (table.length === 0) throw new Error('The file is empty.')
  const headers = table[0]
  const col = {
    timestamp: findColumn(headers, /^timestamp$/i),
    email: findColumn(headers, /^email address$/i, /^email$/i),
    name: findColumn(headers, /^name$/i, /^full name$/i),
    emergencyPhone: findColumn(headers, /^emergency contact phone/i),
    emergencyContact: findColumn(headers, /^emergency contact$/i, /^emergency contact name/i),
    phone: findColumn(headers, /^phone number$/i, /^phone$/i),
  }
  if (col.timestamp < 0 || col.name < 0) {
    throw new Error('This doesn’t look like the waiver responses export: it needs "Timestamp" and "Name" columns.')
  }
  // Every agreement on the form is a required checkbox; their columns start with these.
  const agreementCols = headers
    .map((h, i) => ({ h: h.trim(), i }))
    .filter(({ h }) => /^(1\. Recognize|ADVISORY OF RIGHTS|By submitting this form)/i.test(h))
    .map(({ i }) => i)

  const cell = (r: string[], i: number) => (i >= 0 ? r[i]?.trim().replace(/\s+/g, ' ') || undefined : undefined)
  const rows: FormWaiverRow[] = []
  const skipped: WaiverImportResult['skipped'] = []

  table.slice(1).forEach((r, idx) => {
    const line = idx + 2
    const name = cell(r, col.name)
    const rawTime = cell(r, col.timestamp) ?? ''
    const signedAt = parseFormTimestamp(rawTime)
    if (!name) return skipped.push({ line, reason: 'No name' })
    if (!signedAt) return skipped.push({ line, reason: `Couldn't read timestamp "${rawTime}"` })
    if (agreementCols.some((i) => !cell(r, i))) return skipped.push({ line, reason: `${name}: not every agreement box was ticked` })
    rows.push({
      line,
      signedAt,
      name,
      email: cell(r, col.email)?.toLowerCase(),
      phone: cell(r, col.phone),
      emergencyContact: cell(r, col.emergencyContact),
      emergencyPhone: cell(r, col.emergencyPhone),
    })
  })
  return { rows, skipped }
}

interface PersonRow {
  id: string
  first_name: string
  last_name: string
  email: string | null
  guardian_id: string | null
}

/**
 * Same person if the first names agree (allowing a short form like Matt/Matthew)
 * and the last names don't disagree. A last name alone isn't enough: a parent
 * often fills the form in for a child with their own email.
 */
export function namesAgree(formName: string, p: Pick<PersonRow, 'first_name' | 'last_name'>) {
  const { firstName, lastName } = splitName(formName)
  const f1 = normalizeName(firstName)
  const f2 = normalizeName(p.first_name)
  const l1 = normalizeName(lastName)
  const l2 = normalizeName(p.last_name)
  const firstAgree = f1 === f2 || (Math.min(f1.length, f2.length) >= 3 && (f1.startsWith(f2) || f2.startsWith(f1)))
  const lastAgree = !l1 || !l2 || l1 === l2
  return f1 !== '' && firstAgree && lastAgree
}

export async function importFormWaivers(db: D1Database, csvText: string): Promise<WaiverImportResult> {
  const { rows, skipped } = parseFormWaiverCsv(csvText)

  const version = await db
    .prepare('SELECT id FROM waiver_versions WHERE label = ?')
    .bind(GOOGLE_FORM_WAIVER_LABEL)
    .first<{ id: number }>()
  if (!version) throw new Error(`Waiver version "${GOOGLE_FORM_WAIVER_LABEL}" is missing from the database.`)

  const [people, existing] = await Promise.all([
    db.prepare('SELECT id, first_name, last_name, email, guardian_id FROM people').all<PersonRow>(),
    db.prepare("SELECT person_id, signed_at FROM waivers WHERE source = 'google_form_import'").all<{ person_id: string; signed_at: string }>(),
  ])

  const adultsByEmail = new Map<string, PersonRow[]>()
  const adultsByName = new Map<string, string>()
  for (const p of people.results) {
    if (p.guardian_id) continue
    const fullName = normalizeName(`${p.first_name} ${p.last_name}`)
    if (!adultsByName.has(fullName)) adultsByName.set(fullName, p.id)
    if (!p.email) continue
    const key = p.email.toLowerCase()
    adultsByEmail.set(key, [...(adultsByEmail.get(key) ?? []), p])
  }
  const alreadySigned = new Set(existing.results.map((w) => `${w.person_id}|${w.signed_at}`))
  // People created earlier in this import, by email (or name when there's no email) + name.
  const createdHere = new Map<string, string>()
  const createdIds = new Set<string>()
  const matchedIds = new Set<string>()

  const result: WaiverImportResult = {
    rows: rows.length + skipped.length,
    imported: 0,
    alreadyImported: 0,
    peopleMatched: 0,
    peopleAdded: 0,
    skipped,
    nameMismatches: [],
  }
  const now = new Date().toISOString()
  const statements: D1PreparedStatement[] = []

  // Oldest first, so a person's details end up from their earliest response and later ones only fill gaps.
  rows.sort((a, b) => a.signedAt.localeCompare(b.signedAt))

  for (const row of rows) {
    const createdKey = `${row.email ?? ''}|${normalizeName(row.name)}`
    let personId = createdHere.get(createdKey)
    let isNew = false

    if (!personId && !row.email) personId = adultsByName.get(normalizeName(row.name))

    if (!personId && row.email) {
      const candidates = adultsByEmail.get(row.email) ?? []
      const match = candidates.find((p) => namesAgree(row.name, p))
      if (match) personId = match.id
      else if (candidates.length > 0) {
        const other = candidates[0]
        result.nameMismatches.push({
          line: row.line,
          name: row.name,
          existingName: `${other.first_name} ${other.last_name}`.trim(),
          email: row.email,
        })
      }
    }

    if (!personId) {
      personId = crypto.randomUUID()
      isNew = true
      const { firstName, lastName } = splitName(row.name)
      statements.push(
        db
          .prepare(
            `INSERT INTO people (id, first_name, last_name, email, phone, emergency_contact_name, emergency_contact_phone, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(personId, firstName, lastName, row.email ?? null, row.phone ?? null, row.emergencyContact ?? null, row.emergencyPhone ?? null, now, now),
      )
      createdHere.set(createdKey, personId)
      createdIds.add(personId)
      result.peopleAdded++
    }

    if (alreadySigned.has(`${personId}|${row.signedAt}`)) {
      result.alreadyImported++
      continue
    }

    if (!isNew) {
      if (!createdIds.has(personId) && !matchedIds.has(personId)) {
        matchedIds.add(personId)
        result.peopleMatched++
      }
      statements.push(
        db
          .prepare(
            `UPDATE people SET phone = COALESCE(phone, ?), emergency_contact_name = COALESCE(emergency_contact_name, ?),
               emergency_contact_phone = COALESCE(emergency_contact_phone, ?), updated_at = ?
             WHERE id = ?`,
          )
          .bind(row.phone ?? null, row.emergencyContact ?? null, row.emergencyPhone ?? null, now, personId),
      )
    }

    statements.push(
      db
        .prepare(
          `INSERT INTO waivers (id, person_id, signed_by_id, waiver_version_id, signature_name, signed_at, source)
           VALUES (?, ?, ?, ?, ?, ?, 'google_form_import')`,
        )
        .bind(crypto.randomUUID(), personId, personId, version.id, row.name, row.signedAt),
    )
    alreadySigned.add(`${personId}|${row.signedAt}`)
    result.imported++
  }

  if (statements.length > 0) await db.batch(statements)
  return result
}
