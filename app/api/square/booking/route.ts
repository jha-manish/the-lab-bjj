export const runtime = 'edge'

import { NextRequest, NextResponse } from 'next/server'
import {
  squareFetch,
  LOCATION_ID,
  findOrCreateCustomer,
  getPublicSquareErrorMessage,
  getPublicSquareErrorStatus,
  throwSquareApiError,
  transformBooking,
} from '@/lib/square'
import { formatAttribution, type Attribution } from '@/lib/attribution'
import { getDb } from '@/lib/db'
import { TRIAL_CLASSES } from '@/lib/trial-classes'
import { parseWaiverSubmission, recordBooking, recordWaiver, WaiverValidationError, type WaiverSubmission } from '@/lib/waivers'

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      serviceVariationId: string
      serviceVariationVersion: string
      teamMemberId: string
      startAt: string
      customerName: string
      customerEmail: string
      customerPhone: string
      sourceId?: string
      amountMoney?: { amount: number; currency: string }
      attribution?: Attribution | null
      waiver?: unknown
    }

    const {
      serviceVariationId,
      serviceVariationVersion,
      teamMemberId,
      startAt,
      customerName,
      customerEmail,
      customerPhone,
      sourceId,
      amountMoney,
      attribution,
    } = body

    // Free trial classes need a signed waiver before anyone gets on the mat.
    const trialClass = TRIAL_CLASSES.find((c) => c.variationId === serviceVariationId)
    let waiver: WaiverSubmission | undefined
    if (trialClass) {
      try {
        waiver = parseWaiverSubmission(body.waiver, {
          requireChild: trialClass.level === 'Ages 5–14',
          bookerName: customerName ?? '',
        })
      } catch (err) {
        if (err instanceof WaiverValidationError) return NextResponse.json({ error: err.message }, { status: 400 })
        throw err
      }
    }

    const customerId = await findOrCreateCustomer(customerEmail, customerName, customerPhone)

    // Save the signed waiver first: if this fails, no booking is made.
    let participantId: string | undefined
    if (waiver) {
      try {
        const recorded = await recordWaiver(getDb(), {
          booker: { name: customerName, email: customerEmail, phone: customerPhone, squareCustomerId: customerId },
          waiver,
          ipAddress: request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
          userAgent: request.headers.get('user-agent'),
        })
        participantId = recorded.participantId
      } catch (err) {
        if (err instanceof WaiverValidationError) return NextResponse.json({ error: err.message }, { status: 409 })
        console.error('Waiver save failed:', err)
        return NextResponse.json(
          { error: 'We could not save your waiver, so the class was not booked. Please try again in a moment or contact us for help.' },
          { status: 500 },
        )
      }
    }

    const customerNote = waiver?.child
      ? `Booked via The Jiu-Jitsu Lab website · Child: ${waiver.child.firstName} ${waiver.child.lastName} (DOB ${waiver.child.dateOfBirth}) · Waiver signed`
      : waiver
        ? 'Booked via The Jiu-Jitsu Lab website · Waiver signed'
        : 'Booked via The Jiu-Jitsu Lab website'

    // Create booking
    const bookingRes = await squareFetch('/bookings', {
      method: 'POST',
      body: JSON.stringify({
        idempotency_key: crypto.randomUUID(),
        booking: {
          location_id: LOCATION_ID,
          start_at: startAt,
          customer_id: customerId,
          customer_note: customerNote,
          seller_note: formatAttribution(attribution ?? null),
          appointment_segments: [
            {
              service_variation_id: serviceVariationId,
              service_variation_version: parseInt(serviceVariationVersion, 10),
              team_member_id: teamMemberId,
              duration_minutes: 60,
            },
          ],
        },
      }),
    })

    if (!bookingRes.ok) {
      await throwSquareApiError(
        bookingRes,
        'Booking failed',
        'We could not create the booking. Please try again in a moment or contact us for help.'
      )
    }

    const bookingData = (await bookingRes.json()) as { booking?: Record<string, unknown> }
    if (!bookingData.booking) throw new Error('No booking returned')

    if (trialClass && participantId) {
      // The booking already exists in Square; a failure here only loses our copy, so log and carry on.
      try {
        await recordBooking(getDb(), {
          personId: participantId,
          squareBookingId: bookingData.booking.id as string,
          className: trialClass.name,
          startsAt: startAt,
          isTrial: true,
          utmSource: attribution?.utmSource,
          utmMedium: attribution?.utmMedium,
          utmCampaign: attribution?.utmCampaign,
        })
      } catch (err) {
        console.error('Booking record save failed:', err)
      }
    }

    // Take payment if provided
    if (sourceId && amountMoney && amountMoney.amount > 0) {
      const payRes = await squareFetch('/payments', {
        method: 'POST',
        body: JSON.stringify({
          idempotency_key: crypto.randomUUID(),
          source_id: sourceId,
          amount_money: {
            amount: amountMoney.amount,
            currency: amountMoney.currency ?? 'CAD',
          },
          location_id: LOCATION_ID,
          customer_id: customerId,
          note: `Booking: ${serviceVariationId}`,
        }),
      })
      if (!payRes.ok) {
        await throwSquareApiError(
          payRes,
          'Booking payment failed',
          'We created the booking, but could not complete the payment. Please check your card details and contact us if you need help.'
        )
      }
    }

    return NextResponse.json({ booking: transformBooking(bookingData.booking) })
  } catch (err) {
    console.error('Square booking error:', err)
    return NextResponse.json(
      { error: getPublicSquareErrorMessage(err, 'We could not complete the booking. Please try again in a moment or contact us for help.') },
      { status: getPublicSquareErrorStatus(err) }
    )
  }
}
