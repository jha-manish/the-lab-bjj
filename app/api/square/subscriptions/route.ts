export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import {
  findOrCreateCustomer,
  saveCardOnFile,
  createSquareSubscription,
  fetchSubscriptionPlans,
  getPublicSquareErrorMessage,
  getPublicSquareErrorStatus,
} from '@/lib/square'
import { getDb } from '@/lib/db'
import { isYouthPlanName, recordSubscriptionMembership } from '@/lib/memberships'
import { parseWaiverSubmission, recordWaiver, WaiverValidationError, type WaiverSubmission } from '@/lib/waivers'

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      sourceId: string
      planVariationId: string
      customerName: string
      customerEmail: string
      customerPhone: string
      waiver?: unknown
    }

    const { sourceId, planVariationId, customerName, customerEmail, customerPhone } = body

    if (!sourceId || !planVariationId || !customerName || !customerEmail || !customerPhone) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    // Resolve the plan server-side so pricing never comes from the client
    const plans = await fetchSubscriptionPlans()
    const plan = plans.find((p) => p.id === planVariationId)
    if (!plan) return NextResponse.json({ error: 'That subscription plan is no longer available.' }, { status: 400 })
    const planName = plan.planName ?? plan.name

    // Every membership needs a signed waiver; youth plans are signed by the parent for the child.
    let waiver: WaiverSubmission
    try {
      waiver = parseWaiverSubmission(body.waiver, { requireChild: isYouthPlanName(planName), bookerName: customerName })
    } catch (err) {
      if (err instanceof WaiverValidationError) return NextResponse.json({ error: err.message }, { status: 400 })
      throw err
    }

    const customerId = await findOrCreateCustomer(customerEmail, customerName, customerPhone)
    if (!customerId) throw new Error('Could not create customer')

    // Save the waiver before touching the card: if this fails, nothing is billed.
    let recorded: Awaited<ReturnType<typeof recordWaiver>>
    try {
      recorded = await recordWaiver(getDb(), {
        booker: { name: customerName, email: customerEmail, phone: customerPhone, squareCustomerId: customerId },
        waiver,
        ipAddress: request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
        userAgent: request.headers.get('user-agent'),
      })
    } catch (err) {
      if (err instanceof WaiverValidationError) return NextResponse.json({ error: err.message }, { status: 409 })
      console.error('Waiver save failed:', err)
      return NextResponse.json(
        { error: 'We could not save your waiver, so your card was not charged. Please try again in a moment or contact us for help.' },
        { status: 500 },
      )
    }

    const cardId = await saveCardOnFile(customerId, sourceId)
    const subscription = await createSquareSubscription({ customerId, plan, cardId })

    // The subscription already exists in Square; a failure here only loses our copy, so log and carry on.
    const recurringPhase = plan.phases[plan.phases.length - 1]
    try {
      await recordSubscriptionMembership(getDb(), {
        personId: recorded.participantId,
        payerId: recorded.bookerId,
        planName,
        squareSubscriptionId: subscription.id,
        squarePlanVariationId: plan.id,
        squareStatus: subscription.status,
        priceCents: recurringPhase?.priceCents,
        currency: recurringPhase?.currency,
      })
    } catch (err) {
      console.error(`Membership record save failed for subscription ${subscription.id}:`, err)
    }

    return NextResponse.json({ subscription })
  } catch (err) {
    console.error('Square subscription signup error:', err)
    return NextResponse.json(
      {
        error: getPublicSquareErrorMessage(
          err,
          'We could not complete your subscription signup. Please try again or contact us for help.'
        ),
      },
      { status: getPublicSquareErrorStatus(err) }
    )
  }
}
