export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import {
  squareFetch,
  LOCATION_ID,
  findOrCreateCustomer,
  getPublicSquareErrorMessage,
  getPublicSquareErrorStatus,
  throwSquareApiError,
  validateMembershipCheckout,
} from '@/lib/square'
import { getDb } from '@/lib/db'
import { isYouthPlanName, recordPrepaidMembership } from '@/lib/memberships'
import { parseMemberPhoto, saveMemberPhoto } from '@/lib/photos'
import { parseWaiverSubmission, recordWaiver, WaiverValidationError, type WaiverSubmission } from '@/lib/waivers'

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      sourceId: string
      amountMoney?: { amount: number; currency: string }
      customerName: string
      customerEmail: string
      customerPhone: string
      note?: string
      itemVariationId?: string
      discountId?: string
      waiver?: unknown
      photo?: unknown
    }

    const { sourceId, amountMoney, customerName, customerEmail, customerPhone, note, itemVariationId, discountId } = body

    if (!sourceId || !customerName || !customerEmail || !customerPhone) {
      return NextResponse.json({ error: 'Missing required payment fields' }, { status: 400 })
    }

    let validatedAmountMoney: { amount: number; currency: string }
    let validatedNote = note ?? 'The Jiu-Jitsu Lab purchase'
    let checkout: Awaited<ReturnType<typeof validateMembershipCheckout>> | undefined
    let waiver: WaiverSubmission | undefined
    let photo: Uint8Array | undefined

    if (itemVariationId || discountId) {
      if (!itemVariationId) {
        return NextResponse.json({ error: 'Missing membership variation' }, { status: 400 })
      }

      try {
        checkout = await validateMembershipCheckout(itemVariationId, discountId)
      } catch (err) {
        console.error('Square payment membership validation error:', err)
        return NextResponse.json(
          { error: 'We could not verify that membership selection. Please refresh the page and try again.' },
          { status: 400 }
        )
      }

      validatedAmountMoney = {
        amount: checkout.totalAmountCents,
        currency: checkout.currency,
      }
      validatedNote = `${checkout.discount ? 'Pre-paid' : 'Monthly'} membership: ${checkout.membershipName}`

      // Every membership needs a signed waiver (kids' are signed by the parent for the child)
      // and a photo of whoever trains, so coaches can recognise them.
      try {
        const forChild = isYouthPlanName(checkout.membershipName)
        waiver = parseWaiverSubmission(body.waiver, { requireChild: forChild, bookerName: customerName })
        photo = parseMemberPhoto(body.photo, forChild)
      } catch (err) {
        if (err instanceof WaiverValidationError) return NextResponse.json({ error: err.message }, { status: 400 })
        throw err
      }
    } else if (!amountMoney || !Number.isFinite(amountMoney.amount) || amountMoney.amount <= 0) {
      return NextResponse.json({ error: 'Missing payment amount' }, { status: 400 })
    } else {
      validatedAmountMoney = amountMoney
    }

    const customerId = await findOrCreateCustomer(customerEmail, customerName, customerPhone)

    // Save the waiver and photo before charging the card: if this fails, nothing is charged.
    let recorded: Awaited<ReturnType<typeof recordWaiver>> | undefined
    if (waiver) {
      try {
        recorded = await recordWaiver(getDb(), {
          booker: { name: customerName, email: customerEmail, phone: customerPhone, squareCustomerId: customerId },
          waiver,
          ipAddress: request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
          userAgent: request.headers.get('user-agent'),
        })
        if (photo) await saveMemberPhoto(getDb(), recorded.participantId, photo)
      } catch (err) {
        if (err instanceof WaiverValidationError) return NextResponse.json({ error: err.message }, { status: 409 })
        console.error('Waiver save failed:', err)
        return NextResponse.json(
          { error: 'We could not save your waiver, so your card was not charged. Please try again in a moment or contact us for help.' },
          { status: 500 },
        )
      }
    }

    const payRes = await squareFetch('/payments', {
      method: 'POST',
      body: JSON.stringify({
        idempotency_key: crypto.randomUUID(),
        source_id: sourceId,
        amount_money: {
          amount: validatedAmountMoney.amount,
          currency: validatedAmountMoney.currency ?? 'CAD',
        },
        location_id: LOCATION_ID,
        customer_id: customerId,
        note: validatedNote,
      }),
    })

    if (!payRes.ok) {
      await throwSquareApiError(
        payRes,
        'Payment failed',
        'We could not complete the payment. Please check your card details and try again, or use a different card.'
      )
    }

    const data = (await payRes.json()) as { payment?: { id: string } }

    if (checkout && recorded && data.payment?.id) {
      // The payment already went through in Square; a failure here only loses our copy, so log and carry on.
      try {
        await recordPrepaidMembership(getDb(), {
          personId: recorded.participantId,
          payerId: recorded.bookerId,
          planName: checkout.discount ? `${checkout.membershipName} (${checkout.discount.name})` : checkout.membershipName,
          squarePaymentId: data.payment.id,
          duration: checkout.duration,
          priceCents: checkout.totalAmountCents,
          currency: checkout.currency,
        })
      } catch (err) {
        console.error(`Membership record save failed for payment ${data.payment.id}:`, err)
      }
    }

    return NextResponse.json({ payment: data.payment })
  } catch (err) {
    console.error('Square payment error:', err)
    return NextResponse.json(
      { error: getPublicSquareErrorMessage(err, 'We could not complete the payment. Please try again in a moment or contact us for help.') },
      { status: getPublicSquareErrorStatus(err) }
    )
  }
}
