// Loads every Square subscription at the gym's location, plus the customers
// and plan names behind them, for the staff member list.

import { LOCATION_ID, squareFetch } from '@/lib/square'

export type SubscriptionStatus = 'ACTIVE' | 'PENDING' | 'PAUSED' | 'CANCELED' | 'DEACTIVATED' | string

export interface SquareSubscription {
  id: string
  customerId: string
  planName: string
  status: SubscriptionStatus
  startDate?: string
  /** Square's charged-through date: billed up to (not including) this day, so it's also the next billing date. */
  chargedThroughDate?: string
  canceledDate?: string
  /** A scheduled or current pause: no billing from pausedFrom until resumesOn. */
  pausedFrom?: string
  resumesOn?: string
}

export interface SquareCustomer {
  id: string
  name?: string
  email?: string
  phone?: string
  createdAt?: string
}

export interface SquareMembersData {
  subscriptions: SquareSubscription[]
  customers: Map<string, SquareCustomer>
}

type Raw = Record<string, unknown>

async function postJson(path: string, body: object, context: string): Promise<Raw> {
  const res = await squareFetch(path, { method: 'POST', body: JSON.stringify(body), cache: 'no-store' })
  if (!res.ok) throw new Error(`Square ${context} ${res.status}: ${await res.text()}`)
  return (await res.json()) as Raw
}

async function searchAllSubscriptions(): Promise<Raw[]> {
  const all: Raw[] = []
  let cursor: string | undefined
  // Hard page cap so a Square bug can never loop forever.
  for (let page = 0; page < 50; page++) {
    const data = await postJson(
      '/subscriptions/search',
      { limit: 200, cursor, include: ['actions'], query: { filter: { location_ids: [LOCATION_ID] } } },
      'subscriptions search',
    )
    all.push(...((data.subscriptions as Raw[] | undefined) ?? []))
    cursor = data.cursor as string | undefined
    if (!cursor) break
  }
  return all
}

async function fetchPlanNames(variationIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  for (let i = 0; i < variationIds.length; i += 1000) {
    const data = await postJson(
      '/catalog/batch-retrieve',
      { object_ids: variationIds.slice(i, i + 1000), include_related_objects: true, include_deleted_objects: true },
      'plan lookup',
    )
    const planNameById = new Map<string, string>()
    for (const obj of (data.related_objects as Raw[] | undefined) ?? []) {
      if (obj.type !== 'SUBSCRIPTION_PLAN') continue
      const name = (obj.subscription_plan_data as Raw | undefined)?.name
      if (typeof name === 'string') planNameById.set(obj.id as string, name)
    }
    for (const obj of (data.objects as Raw[] | undefined) ?? []) {
      if (obj.type !== 'SUBSCRIPTION_PLAN_VARIATION') continue
      const d = (obj.subscription_plan_variation_data ?? {}) as Raw
      const planName = planNameById.get(d.subscription_plan_id as string)
      const variationName = typeof d.name === 'string' ? d.name : undefined
      names.set(obj.id as string, planName ?? variationName ?? 'Unknown plan')
    }
  }
  return names
}

export async function fetchCustomers(customerIds: string[]): Promise<Map<string, SquareCustomer>> {
  const customers = new Map<string, SquareCustomer>()
  for (let i = 0; i < customerIds.length; i += 100) {
    const data = await postJson('/customers/bulk-retrieve', { customer_ids: customerIds.slice(i, i + 100) }, 'customers')
    const responses = (data.responses ?? {}) as Record<string, Raw>
    for (const [id, entry] of Object.entries(responses)) {
      const c = entry.customer as Raw | undefined
      if (!c) continue
      const name = [c.given_name, c.family_name].filter((p) => typeof p === 'string' && p.trim()).join(' ')
      customers.set(id, {
        id,
        name: name || (typeof c.company_name === 'string' ? c.company_name : undefined),
        email: typeof c.email_address === 'string' ? c.email_address.toLowerCase() : undefined,
        phone: typeof c.phone_number === 'string' ? c.phone_number : undefined,
        createdAt: typeof c.created_at === 'string' ? c.created_at : undefined,
      })
    }
  }
  return customers
}

export async function fetchSquareMembers(): Promise<SquareMembersData> {
  return withPlansAndCustomers(await searchAllSubscriptions())
}

/**
 * Loads specific subscriptions (e.g. the ones a webhook mentions), skipping any
 * that don't exist or belong to another location.
 */
export async function fetchSquareSubscriptionsById(ids: string[]): Promise<SquareMembersData> {
  const raw: Raw[] = []
  for (const id of Array.from(new Set(ids))) {
    const res = await squareFetch(`/subscriptions/${encodeURIComponent(id)}?include=actions`, { cache: 'no-store' })
    // 400 is what Square returns for an id it doesn't recognise (e.g. its dashboard's test events).
    if (res.status === 404 || res.status === 400) {
      console.warn(`Square subscription ${id} not found (${res.status}); skipping`)
      continue
    }
    if (!res.ok) throw new Error(`Square subscription ${id} ${res.status}: ${await res.text()}`)
    const sub = ((await res.json()) as Raw).subscription as Raw | undefined
    if (sub && sub.location_id === LOCATION_ID) raw.push(sub)
  }
  return withPlansAndCustomers(raw)
}

async function withPlansAndCustomers(raw: Raw[]): Promise<SquareMembersData> {
  if (raw.length === 0) return { subscriptions: [], customers: new Map() }
  const variationIds = Array.from(new Set(raw.map((s) => s.plan_variation_id as string).filter(Boolean)))
  const customerIds = Array.from(new Set(raw.map((s) => s.customer_id as string).filter(Boolean)))
  const [planNames, customers] = await Promise.all([fetchPlanNames(variationIds), fetchCustomers(customerIds)])

  const subscriptions: SquareSubscription[] = raw.map((s) => {
    const actions = (s.actions as Raw[] | undefined) ?? []
    const pause = actions.find((a) => a.type === 'PAUSE')
    const resume = actions.find((a) => a.type === 'RESUME')
    return {
      id: s.id as string,
      customerId: s.customer_id as string,
      planName: planNames.get(s.plan_variation_id as string) ?? 'Unknown plan',
      status: (s.status as string) ?? 'UNKNOWN',
      startDate: s.start_date as string | undefined,
      chargedThroughDate: s.charged_through_date as string | undefined,
      canceledDate: s.canceled_date as string | undefined,
      pausedFrom: (pause?.effective_date as string | undefined) ?? (s.status === 'PAUSED' ? (s.paused_date as string | undefined) : undefined),
      resumesOn: resume?.effective_date as string | undefined,
    }
  })

  return { subscriptions, customers }
}
