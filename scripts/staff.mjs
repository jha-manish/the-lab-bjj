#!/usr/bin/env node
// Manage staff sign-ins for /admin.
//
//   node scripts/staff.mjs add <email> "<Full Name>" --remote   add a staff member (asks for a password)
//   node scripts/staff.mjs password <email> --remote            set a new password (signs them out everywhere)
//   node scripts/staff.mjs disable <email> --remote             block sign-in (signs them out everywhere)
//   node scripts/staff.mjs enable <email> --remote              allow sign-in again
//   node scripts/staff.mjs list --remote                        show staff accounts
//
// Use --remote for the live site's database, or --local for `npm run dev`.
// Passwords are typed at a hidden prompt (or piped on stdin) and only their
// PBKDF2 hash is stored, in the same format as lib/admin/passwords.ts.

import { execFileSync } from 'node:child_process'
import { randomUUID, webcrypto } from 'node:crypto'
import { createInterface } from 'node:readline'

const { subtle } = webcrypto
const ITERATIONS = 100_000
const MIN_PASSWORD_LENGTH = 10

function fail(message) {
  console.error(`\n${message}\n`)
  process.exit(1)
}

const args = process.argv.slice(2)
const target = args.includes('--remote') ? '--remote' : args.includes('--local') ? '--local' : null
const [command, ...rest] = args.filter((a) => a !== '--remote' && a !== '--local')
if (!target) fail('Add --remote (the live site) or --local (npm run dev).')

const sql = (value) => (value === null || value === undefined ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`)

function d1(statement) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'thelab', target, '--json', '--command', statement], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return JSON.parse(out)
}

function readPassword(prompt) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      // Piped input: first line is the password.
      let data = ''
      process.stdin.on('data', (chunk) => (data += chunk))
      process.stdin.on('end', () => resolve(data.split(/\r?\n/)[0]))
      return
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    rl._writeToOutput = (s) => {
      if (s.startsWith(prompt)) rl.output.write(prompt)
    }
    // Ctrl+C / Ctrl+D closes the prompt without an answer: stop cleanly, nothing saved.
    let answered = false
    rl.on('SIGINT', () => fail('Cancelled. Nothing was saved.'))
    rl.on('close', () => {
      if (!answered) fail('Cancelled. Nothing was saved.')
    })
    rl.question(prompt, (answer) => {
      answered = true
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
  })
}

async function askNewPassword() {
  const password = await readPassword('New password: ')
  if (password.length < MIN_PASSWORD_LENGTH) fail(`The password must be at least ${MIN_PASSWORD_LENGTH} characters.`)
  if (process.stdin.isTTY) {
    const again = await readPassword('Type it again: ')
    if (again !== password) fail('The passwords didn’t match.')
  }
  return password
}

async function hashPassword(password) {
  const salt = webcrypto.getRandomValues(new Uint8Array(16))
  const key = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256)
  return `pbkdf2-sha256$${ITERATIONS}$${Buffer.from(salt).toString('base64')}$${Buffer.from(bits).toString('base64')}`
}

function normalizeEmail(email) {
  const e = (email ?? '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail(`"${email ?? ''}" isn’t a valid email.`)
  return e
}

function findStaff(email) {
  return d1(`SELECT id, email, name, disabled FROM staff_users WHERE lower(email) = ${sql(email)}`)[0].results[0]
}

const now = new Date().toISOString()
const where = target === '--remote' ? 'the live database' : 'the local database'

switch (command) {
  case 'add': {
    const email = normalizeEmail(rest[0])
    const name = (rest[1] ?? '').trim()
    if (!name) fail('Usage: node scripts/staff.mjs add <email> "<Full Name>" --remote')
    if (findStaff(email)) fail(`${email} already has an account. Use "password" to reset it.`)
    const hash = await hashPassword(await askNewPassword())
    d1(
      `INSERT INTO staff_users (id, email, name, password_hash, created_at, updated_at)
       VALUES (${sql(randomUUID())}, ${sql(email)}, ${sql(name)}, ${sql(hash)}, ${sql(now)}, ${sql(now)})`,
    )
    console.log(`Added ${name} <${email}> to ${where}. They can sign in at /admin/login.`)
    break
  }
  case 'password': {
    const email = normalizeEmail(rest[0])
    const staff = findStaff(email)
    if (!staff) fail(`No staff account for ${email}.`)
    const hash = await hashPassword(await askNewPassword())
    d1(
      `UPDATE staff_users SET password_hash = ${sql(hash)}, updated_at = ${sql(now)} WHERE id = ${sql(staff.id)};
       DELETE FROM staff_sessions WHERE staff_id = ${sql(staff.id)};
       DELETE FROM login_attempts WHERE key = ${sql(`email:${email}`)}`,
    )
    console.log(`Password changed for ${staff.name} in ${where}; they've been signed out everywhere.`)
    break
  }
  case 'disable':
  case 'enable': {
    const email = normalizeEmail(rest[0])
    const staff = findStaff(email)
    if (!staff) fail(`No staff account for ${email}.`)
    const disabled = command === 'disable' ? 1 : 0
    d1(
      `UPDATE staff_users SET disabled = ${disabled}, updated_at = ${sql(now)} WHERE id = ${sql(staff.id)};
       ${disabled ? `DELETE FROM staff_sessions WHERE staff_id = ${sql(staff.id)};` : ''}`,
    )
    console.log(`${staff.name} ${disabled ? 'can no longer sign in (and was signed out)' : 'can sign in again'} on ${where}.`)
    break
  }
  case 'list': {
    const rows = d1('SELECT email, name, disabled, last_login_at FROM staff_users ORDER BY name')[0].results
    if (rows.length === 0) console.log(`No staff accounts in ${where} yet.`)
    for (const r of rows) {
      console.log(`${r.disabled ? '✗' : '✓'} ${r.name} <${r.email}>  last sign-in: ${r.last_login_at ?? 'never'}`)
    }
    break
  }
  default:
    fail('Commands: add, password, disable, enable, list. Add --remote or --local.')
}
