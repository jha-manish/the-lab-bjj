// Square is the only record of billing. The dashboard and member list read it
// live; to keep page loads quick, the data is kept for a few minutes in
// Cloudflare's edge cache (not the database). Staff can clear it with Refresh.
// Where there's no edge cache (e.g. `next dev`), every load reads Square. Cache API
// entries are only read by this code (cache.match); they are never served to visitors.

import { loadMembershipSquareData, type MembershipSquareData } from '@/lib/admin/membership-stats'
import type { SquareCustomer } from '@/lib/admin/square-members'

const CACHE_SECONDS = 5 * 60
const CACHE_PATH = '/__square-cache/membership-data-v1'

interface Cached {
  fetchedAt: string
  data: Omit<MembershipSquareData, 'customers' | 'subscriptions'> & {
    customers: [string, SquareCustomer][]
    subscriptions: { subscriptions: MembershipSquareData['subscriptions']['subscriptions']; customers: [string, SquareCustomer][] }
  }
}

function edgeCache(): Cache | undefined {
  try {
    return (globalThis as { caches?: { default?: Cache } }).caches?.default
  } catch {
    return undefined
  }
}

const keyFor = (host: string) => new Request(`https://${host}${CACHE_PATH}`)

function pack(data: MembershipSquareData, fetchedAt: string): Cached {
  return {
    fetchedAt,
    data: {
      ...data,
      customers: Array.from(data.customers),
      subscriptions: { subscriptions: data.subscriptions.subscriptions, customers: Array.from(data.subscriptions.customers) },
    },
  }
}

function unpack(c: Cached): { data: MembershipSquareData; fetchedAt: string } {
  return {
    fetchedAt: c.fetchedAt,
    data: {
      ...c.data,
      customers: new Map(c.data.customers),
      subscriptions: { subscriptions: c.data.subscriptions.subscriptions, customers: new Map(c.data.subscriptions.customers) },
    },
  }
}

/** Square membership data, from the edge cache when it's under 5 minutes old. `host` is the site's host name. */
export async function getMembershipSquareData(host: string | null): Promise<{ data: MembershipSquareData; fetchedAt: string }> {
  const cache = host ? edgeCache() : undefined
  if (cache) {
    try {
      const hit = await cache.match(keyFor(host!))
      if (hit) return unpack((await hit.json()) as Cached)
    } catch (err) {
      console.warn('Square cache read failed; reading Square', err)
    }
  }

  const fetchedAt = new Date().toISOString()
  const data = await loadMembershipSquareData()
  if (cache) {
    try {
      const body = JSON.stringify(pack(data, fetchedAt))
      await cache.put(
        keyFor(host!),
        new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${CACHE_SECONDS}` } }),
      )
    } catch (err) {
      console.warn('Square cache write failed', err)
    }
  }
  return { data, fetchedAt }
}

/** Drops the cached Square data so the next page load reads Square. */
export async function clearMembershipSquareCache(host: string) {
  await edgeCache()?.delete(keyFor(host))
}
