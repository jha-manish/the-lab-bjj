// Access to the `thelab` Cloudflare D1 database (bound as DB in wrangler.toml).
//
// Only usable from edge routes/pages. In `next dev`, next.config.ts calls
// setupDevPlatform(), which backs DB with a local SQLite copy under
// .wrangler/state (create it with: npx wrangler d1 migrations apply thelab --local).

import { getRequestContext } from '@cloudflare/next-on-pages'

// Minimal D1 typings (avoids pulling in all of @cloudflare/workers-types).
export interface D1Result<T = Record<string, unknown>> {
  results: T[]
  success: boolean
  meta: { changes?: number; last_row_id?: number; [key: string]: unknown }
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>
}

declare global {
  interface CloudflareEnv {
    DB: D1Database
  }
}

export function getDb(): D1Database {
  const db = getRequestContext().env.DB as D1Database | undefined
  if (!db) throw new Error('D1 binding "DB" is not configured')
  return db
}

export function nowIso() {
  return new Date().toISOString()
}
