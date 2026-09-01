import { fulfillCharge } from '@/lib/payments/fulfill'
import { isMockPayments } from '@/lib/payments'
import { clientIp, isProduction, jsonError } from '@/lib/runtime'
import { LIMITS, rateLimit } from '@/lib/rateLimit'

export const dynamic = 'force-dynamic'

/** Fulfil a supporter payment that has already been charged. */
export async function POST(req: Request) {
  if (isProduction() && isMockPayments()) {
    return jsonError('Payments are not configured yet.', 503)
  }

  if (
    !(await rateLimit(
      `supporter:${clientIp(req)}`,
      LIMITS.supporter.max,
      LIMITS.supporter.windowMs,
    ))
  ) {
    return jsonError('Too many submissions. Please wait a minute.', 429, {
      code: 'rate_limited',
    })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return jsonError('Malformed request.', 400)
  }

  const paymentIntentId =
    typeof (body as Record<string, unknown>).paymentIntentId === 'string'
      ? ((body as Record<string, unknown>).paymentIntentId as string)
      : ''
  if (!paymentIntentId) {
    return jsonError('Missing payment.', 400)
  }

  const result = await fulfillCharge(paymentIntentId)
  if (!result.ok) {
    return Response.json(
      { ok: false, message: result.message },
      { status: result.status },
    )
  }
  if (result.kind !== 'supporter') {
    return jsonError('That payment was for a bid, not a supporter contribution.', 400)
  }

  return Response.json({
    ok: true,
    supporter: result.supporter,
    state: result.state,
  })
}
