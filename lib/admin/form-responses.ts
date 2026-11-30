// Reads the waiver / membership Google Form's responses sheet with a Google
// service account (read-only), so member details never have to be published.
//
// Setup: create a service account in Google Cloud, enable the Google Sheets
// API, create a JSON key, and share the responses sheet (owned by
// admin@labjiujitsu.com) with the service account's email as a Viewer.
//
// Environment variables:
//   GOOGLE_SERVICE_ACCOUNT_EMAIL   client_email from the JSON key
//   GOOGLE_SERVICE_ACCOUNT_KEY     private_key from the JSON key (the "-----BEGIN PRIVATE KEY-----" block;
//                                  literal "\n" sequences are fine)
//   MEMBERS_SHEET_ID               the ID in the responses sheet's URL (/spreadsheets/d/<ID>/edit)
//   MEMBERS_SHEET_RANGE            optional, defaults to "Form Responses 1"

export interface FormResponse {
  submittedAt: string
  email?: string
  name?: string
  phone?: string
  emergencyContact?: string
  emergencyPhone?: string
}

export type FormResponsesResult =
  | { status: 'ok'; responses: FormResponse[] }
  | { status: 'not-configured' }
  | { status: 'error'; message: string }

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly'

let tokenCache: { token: string; expiresAt: number } | undefined

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function jsonToBase64Url(value: object): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)))
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '')
  const binary = atob(body)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

async function getAccessToken(clientEmail: string, privateKeyPem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  if (tokenCache && tokenCache.expiresAt > now + 60) return tokenCache.token

  const unsigned = `${jsonToBase64Url({ alg: 'RS256', typ: 'JWT' })}.${jsonToBase64Url({
    iss: clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  })}`
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)))

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${bytesToBase64Url(signature)}`,
    }),
  })
  if (!res.ok) throw new Error(`Google token ${res.status}: ${await res.text()}`)
  const data = (await res.json()) as { access_token: string; expires_in: number }
  tokenCache = { token: data.access_token, expiresAt: now + data.expires_in }
  return data.access_token
}

/** Finds the column whose header matches, tolerant of small wording changes in the form. */
function findColumn(headers: string[], ...patterns: RegExp[]): number {
  return headers.findIndex((h) => patterns.some((p) => p.test(h.trim())))
}

export function parseResponseRows(rows: string[][]): FormResponse[] {
  if (rows.length < 2) return []
  const headers = rows[0].map((h) => String(h ?? ''))

  const col = {
    submittedAt: findColumn(headers, /^timestamp$/i),
    email: findColumn(headers, /^email address$/i, /^email$/i, /e-?mail/i),
    name: findColumn(headers, /^name$/i, /^full name$/i),
    emergencyPhone: findColumn(headers, /^emergency contact phone/i),
    emergencyContact: findColumn(headers, /^emergency contact$/i, /^emergency contact name/i),
    phone: findColumn(headers, /^phone number$/i, /^phone$/i),
  }

  const cell = (row: string[], index: number) => {
    if (index < 0) return undefined
    const value = String(row[index] ?? '').trim()
    return value || undefined
  }

  return rows
    .slice(1)
    .map((row) => ({
      submittedAt: cell(row, col.submittedAt) ?? '',
      email: cell(row, col.email)?.toLowerCase(),
      name: cell(row, col.name),
      phone: cell(row, col.phone),
      emergencyContact: cell(row, col.emergencyContact),
      emergencyPhone: cell(row, col.emergencyPhone),
    }))
    .filter((r) => r.name || r.email || r.phone)
}

export async function fetchFormResponses(): Promise<FormResponsesResult> {
  const clientEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL
  const privateKey = process.env.GOOGLE_SERVICE_ACCOUNT_KEY
  const sheetId = process.env.MEMBERS_SHEET_ID
  if (!clientEmail || !privateKey || !sheetId) return { status: 'not-configured' }

  const range = process.env.MEMBERS_SHEET_RANGE || 'Form Responses 1'

  try {
    const token = await getAccessToken(clientEmail, privateKey)
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
    if (!res.ok) throw new Error(`Google Sheets ${res.status}: ${await res.text()}`)
    const data = (await res.json()) as { values?: string[][] }
    return { status: 'ok', responses: parseResponseRows(data.values ?? []) }
  } catch (err) {
    console.error('Form responses fetch failed', err)
    return { status: 'error', message: err instanceof Error ? err.message : 'Unknown error' }
  }
}
