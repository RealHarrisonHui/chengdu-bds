import { fulfillCharge } from '@/lib/payments/fulfill'
import { isMockPayments } from '@/lib/payments'
import { clientIp, isProduction, jsonError } from '@/lib/runtime'
import { LIMITS, rateLimit } from '@/lib/rateLimit'

export const dynamic = 'force-dynamic'

/**
 * Fulfil a bid whose deposit has already been charged.
 *
 * The PaymentIntent is created by POST /api/payments/intent and confirmed on the client
 * (or auto-succeeded under the mock provider). This route only inserts the bid once the
 * charge is known to have succeeded — the inverse of the old insert-then-hold path.
 */
export async function POST(req: Request) {
  if (isProduction() && isMockPayments()) {
    return jsonError('Payments are not configured yet.', 503)
  }

  if (!(await rateLimit(`bid:${clientIp(req)}`, LIMITS.bid.max, LIMITS.bid.windowMs))) {
    return jsonError('Too many bids. Please wait a minute.', 429, { code: 'rate_limited' })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return jsonError('Malformed request.', 400, { code: 'invalid' })
  }

  const paymentIntentId =
    typeof (body as Record<string, unknown>).paymentIntentId === 'string'
      ? ((body as Record<string, unknown>).paymentIntentId as string)
      : ''
  if (!paymentIntentId) {
    return jsonError('Missing payment.', 400, { code: 'invalid' })
  }

  const result = await fulfillCharge(paymentIntentId)
  if (!result.ok) {
    return Response.json(
      { ok: false, code: result.code ?? 'invalid', message: result.message, minNextBid: result.minNextBid },
      { status: result.status },
    )
  }
  if (result.kind !== 'bid') {
    return jsonError('That payment was for a supporter contribution, not a bid.', 400)
  }

  return Response.json({
    ...result.result,
    state: result.state,
  })
}
