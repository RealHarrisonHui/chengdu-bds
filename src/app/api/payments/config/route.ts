import { NextResponse } from 'next/server'
import { isMockPayments } from '@/lib/payments'
import { stripePublishableKey } from '@/lib/runtime'

export const dynamic = 'force-dynamic'

/** What the bid/support forms need to decide whether to show Stripe Elements. */
export async function GET() {
  return NextResponse.json({
    mock: isMockPayments(),
    publishableKey: isMockPayments() ? null : stripePublishableKey(),
  })
}
