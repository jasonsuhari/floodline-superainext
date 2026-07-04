import { NextRequest, NextResponse } from 'next/server'
import type { MockCheckoutRequest, MockCheckoutResponse } from '@/types'

function makeConfirmationId(): string {
  return `SL-${Date.now().toString(36).toUpperCase()}`
}

export async function POST(req: NextRequest) {
  let body: MockCheckoutRequest
  try {
    body = await req.json() as MockCheckoutRequest
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const item = body.item
  if (!item?.placementName || !item.fixedCreativeUrl || !item.originalCreativeUrl) {
    return NextResponse.json({ error: 'Missing checkout item details.' }, { status: 400 })
  }

  const response: MockCheckoutResponse = {
    confirmationId: makeConfirmationId(),
    status: 'confirmed',
    inquiryPacket: [
      `Placement: ${item.placementName}`,
      `Format: ${item.mediaType}`,
      `Dates: ${item.campaignDates}`,
      `Budget: ${item.priceEstimate}`,
      `Weekly impressions: ${item.expectedWeeklyImpressions.toLocaleString()}`,
      `Rationale: ${item.rationale}`,
    ].join('\n'),
    nextSteps: [
      'Send availability request to the media owner.',
      'Attach fixed creative for approval.',
      'Hold placement pending final production specs.',
    ],
  }

  return NextResponse.json(response)
}
