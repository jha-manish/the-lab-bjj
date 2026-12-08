// Square webhooks: signature check and which subscriptions an event is about.
// The handler doesn't trust the event body's subscription data; it re-reads each
// subscription from Square and runs the same sync as the staff "Sync from Square".
//
// https://developer.squareup.com/docs/webhooks/step3validate

/** Square signs `notificationUrl + rawBody` with HMAC-SHA256 and sends it base64 in x-square-hmacsha256-signature. */
export async function isValidSquareSignature(opts: {
  rawBody: string
  signature: string | null
  notificationUrl: string
  signatureKey: string
}): Promise<boolean> {
  if (!opts.signature) return false
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(opts.signatureKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(opts.notificationUrl + opts.rawBody)))
  let binary = ''
  for (const b of mac) binary += String.fromCharCode(b)
  const expected = enc.encode(btoa(binary))
  const given = enc.encode(opts.signature.trim())
  // Constant-time compare.
  let diff = expected.length ^ given.length
  for (let i = 0; i < Math.max(expected.length, given.length); i++) diff |= (expected[i] ?? 0) ^ (given[i] ?? 0)
  return diff === 0
}

export interface SquareEvent {
  event_id: string
  type: string
  created_at?: string
  data?: { type?: string; id?: string; object?: Record<string, unknown> }
}

export const HANDLED_EVENT_TYPES = [
  'subscription.created',
  'subscription.updated',
  'invoice.payment_made',
  'invoice.published',
  'invoice.canceled',
  'invoice.deleted',
  'invoice.refunded',
  'invoice.scheduled_charge_failed',
  'payment.updated',
] as const

/** Invoice changes outside subscriptions, and completed card/in-person payments, can start, renew or end an invoice or pre-paid membership. */
const FULL_SYNC_INVOICE_EVENTS = new Set([
  'invoice.payment_made',
  'invoice.published',
  'invoice.canceled',
  'invoice.deleted',
  'invoice.refunded',
  'invoice.scheduled_charge_failed',
])

/**
 * Whether an event needs the full "Sync from Square" (invoices and website or
 * in-person payments), rather than re-reading one subscription.
 */
export function needsFullSync(event: SquareEvent): boolean {
  const obj = event.data?.object ?? {}
  if (FULL_SYNC_INVOICE_EVENTS.has(event.type)) {
    const invoice = obj.invoice as { subscription_id?: unknown } | undefined
    return typeof invoice?.subscription_id !== 'string'
  }
  if (event.type === 'payment.updated') {
    const payment = obj.payment as { status?: unknown } | undefined
    // Invoice payments also arrive as invoice.payment_made; refunds as invoice.refunded or a later sync.
    return payment?.status === 'COMPLETED'
  }
  return false
}

/** Subscription ids an event concerns (empty for events we don't act on). */
export function subscriptionIdsFromEvent(event: SquareEvent): string[] {
  const obj = event.data?.object ?? {}
  if (event.type === 'subscription.created' || event.type === 'subscription.updated') {
    const sub = obj.subscription as { id?: unknown } | undefined
    const id = typeof sub?.id === 'string' ? sub.id : event.data?.id
    return id ? [id] : []
  }
  if (event.type === 'invoice.payment_made') {
    const invoice = obj.invoice as { subscription_id?: unknown } | undefined
    return typeof invoice?.subscription_id === 'string' ? [invoice.subscription_id] : []
  }
  return []
}
