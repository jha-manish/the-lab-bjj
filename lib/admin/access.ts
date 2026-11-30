// Staff-only access for /admin pages.
//
// Cloudflare Access (Zero Trust) sits in front of /admin/* and makes staff
// sign in with Google before the request ever reaches the site. Access then
// forwards a signed JWT in the `Cf-Access-Jwt-Assertion` header. We verify
// that JWT here as well, so if the Access application is ever removed or
// misconfigured, admin pages fail closed instead of exposing member data.
//
// Required environment variables (Cloudflare Pages → Settings → Variables):
//   CF_ACCESS_TEAM_DOMAIN  e.g. "labjiujitsu.cloudflareaccess.com"
//   CF_ACCESS_AUD          the Access application's "Application Audience (AUD) Tag"
// Optional:
//   ADMIN_EMAILS           comma-separated allowlist checked on top of the Access policy
//
// In local development (`next dev`) the check is skipped.

import { headers } from 'next/headers'

type Jwk = JsonWebKey & { kid?: string }

const CERTS_TTL_MS = 60 * 60 * 1000
let certsCache: { teamDomain: string; keys: Jwk[]; expiresAt: number } | undefined

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function decodeJsonPart<T>(part: string): T | null {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlToBytes(part))) as T
  } catch {
    return null
  }
}

async function getAccessKeys(teamDomain: string, forceRefresh = false): Promise<Jwk[]> {
  const now = Date.now()
  if (!forceRefresh && certsCache && certsCache.teamDomain === teamDomain && certsCache.expiresAt > now) {
    return certsCache.keys
  }
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`)
  if (!res.ok) throw new Error(`Cloudflare Access certs ${res.status}`)
  const data = (await res.json()) as { keys?: Jwk[] }
  const keys = data.keys ?? []
  certsCache = { teamDomain, keys, expiresAt: now + CERTS_TTL_MS }
  return keys
}

export async function verifyAccessJwt(token: string, teamDomain: string, audience: string): Promise<string | null> {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [headerPart, payloadPart, signaturePart] = parts

  const header = decodeJsonPart<{ alg?: string; kid?: string }>(headerPart)
  if (!header || header.alg !== 'RS256') return null

  let keys = await getAccessKeys(teamDomain)
  let jwk = keys.find((k) => k.kid === header.kid)
  if (!jwk) {
    // Access rotates its signing keys; refetch once before giving up.
    keys = await getAccessKeys(teamDomain, true)
    jwk = keys.find((k) => k.kid === header.kid)
  }
  if (!jwk) return null

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlToBytes(signaturePart),
    new TextEncoder().encode(`${headerPart}.${payloadPart}`),
  )
  if (!valid) return null

  const claims = decodeJsonPart<{ aud?: string | string[]; exp?: number; nbf?: number; iss?: string; email?: string }>(payloadPart)
  if (!claims) return null
  const nowSeconds = Math.floor(Date.now() / 1000)
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!audiences.includes(audience)) return null
  if (claims.iss !== `https://${teamDomain}`) return null
  if (!claims.exp || claims.exp < nowSeconds) return null
  if (claims.nbf && claims.nbf > nowSeconds + 60) return null
  if (!claims.email) return null

  return claims.email.toLowerCase()
}

export type AdminCheck = { ok: true; email: string } | { ok: false; reason: string }

/** Returns the signed-in staff email, or why access was refused. */
export async function checkAdminAccess(): Promise<AdminCheck> {
  if (process.env.NODE_ENV === 'development') return { ok: true, email: 'local-dev' }

  const teamDomain = process.env.CF_ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, '').replace(/\/$/, '')
  const audience = process.env.CF_ACCESS_AUD?.trim()
  if (!teamDomain || !audience) return { ok: false, reason: 'Cloudflare Access is not configured' }

  const token = (await headers()).get('cf-access-jwt-assertion')
  if (!token) return { ok: false, reason: 'No Cloudflare Access token' }

  let email: string | null
  try {
    email = await verifyAccessJwt(token, teamDomain, audience)
  } catch (err) {
    console.error('Cloudflare Access verification failed', err)
    return { ok: false, reason: 'Could not verify Cloudflare Access token' }
  }
  if (!email) return { ok: false, reason: 'Invalid Cloudflare Access token' }

  const allowlist = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  if (allowlist.length > 0 && !allowlist.includes(email)) return { ok: false, reason: `${email} is not an admin` }

  return { ok: true, email }
}
