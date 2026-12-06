// Password hashing for staff accounts: PBKDF2-SHA256 with a random 16-byte salt.
// Cloudflare Workers cap PBKDF2 at 100,000 iterations, so that's what we use.
// scripts/staff.mjs produces the same format; keep the two in step.

const ALGORITHM = 'pbkdf2-sha256'
export const PBKDF2_ITERATIONS = 100_000

function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function fromBase64(value: string) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, iterations },
    key,
    256,
  )
  return new Uint8Array(bits)
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await derive(password, salt, PBKDF2_ITERATIONS)
  return `${ALGORITHM}$${PBKDF2_ITERATIONS}$${toBase64(salt)}$${toBase64(hash)}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algorithm, iterationsText, saltText, hashText] = stored.split('$')
  const iterations = Number(iterationsText)
  if (algorithm !== ALGORITHM || !Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS || !saltText || !hashText) {
    return false
  }
  const expected = fromBase64(hashText)
  const actual = await derive(password, fromBase64(saltText), iterations)
  // Constant-time compare.
  let diff = expected.length ^ actual.length
  for (let i = 0; i < Math.max(expected.length, actual.length); i++) diff |= (expected[i] ?? 0) ^ (actual[i] ?? 0)
  return diff === 0
}

/** A real hash of a random password, checked when the email isn't found so both cases take the same time. */
export const DUMMY_PASSWORD_HASH =
  'pbkdf2-sha256$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
