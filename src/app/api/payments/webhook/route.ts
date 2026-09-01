import { fulfillCharge } from '@/lib/payments/fulfill'
import { constructWebhookEvent } from '@/lib/payments/stripe'
import { isMockPayments } from '@/lib/payments'
import { jsonError } from '@/lib/runtime'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * Stripe webhook. Source of truth if the bidder closes the tab after paying.
 *
 * Signature-verified. Fulfilment is idempotent, so the matching POST /api/bids from the
 * still-open tab is not a double charge.
 */
export async function POST(req: Request) {
  if (isMockPayments()) {
    return jsonError('Stripe is not enabled.', 503)
  }

  const signature = req.headers.get('stripe-signature')
  if (!signature) return jsonError('Missing Stripe signature.', 400)

  const raw = await req.text()
  let event
  try {
    event = constructWebhookEvent(raw, signature)
  } catch (err) {
    console.error('[webhook] signature failed', err)
    return jsonError('Invalid signature.', 400)
  }

  if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object
    const result = await fulfillCharge(intent.id)
    if (!result.ok && result.status !== 404) {
      // 404 = a PI from another integration, or a test event. Not our problem.
      console.error('[webhook] fulfill failed', intent.id, result.message)
    }
  }

  return Response.json({ received: true })
}
