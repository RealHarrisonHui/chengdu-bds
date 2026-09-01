import { createPendingPayment } from '@/lib/store'
import { depositForPence, poundsToPence } from '@/lib/config'
import { payments, isMockPayments } from '@/lib/payments'
import {
  clientIp,
  isProduction,
  jsonError,
  stripePublishableKey,
} from '@/lib/runtime'
import { LIMITS, rateLimit } from '@/lib/rateLimit'
import { httpUrl, isAllowedLogoUrl, isValidEmail } from '@/lib/validate'
import { SUPPORTER_BY_ID } from '@/lib/zones'
import type { PendingPayload } from '@/lib/types'

export const dynamic = 'force-dynamic'

/**
 * Create a PaymentIntent for a bid deposit or a supporter payment.
 *
 * The bid is *not* inserted here. The client confirms the card, then POST /api/bids
 * (or the webhook) fulfils the charge. That invert is what stops an unpaid logo landing
 * on the kit when Stripe declines.
 */
export async function POST(req: Request) {
  if (isProduction() && isMockPayments()) {
    return jsonError('Payments are not configured yet.', 503)
  }

  if (!(await rateLimit(`intent:${clientIp(req)}`, LIMITS.intent.max, LIMITS.intent.windowMs))) {
    return jsonError('Too many payment attempts. Please wait a minute.', 429, {
      code: 'rate_limited',
    })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return jsonError('Malformed request.', 400)
  }
  const b = body as Record<string, unknown>

  if (b.acceptedTerms !== true) {
    return jsonError('Please accept the terms before paying.', 400)
  }

  const email = typeof b.email === 'string' ? b.email.trim() : ''
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  if (!isValidEmail(email)) {
    return jsonError('Enter a valid email address.', 400)
  }
  if (!name) return jsonError('Enter a name to display.', 400)

  const kind = b.kind === 'supporter' ? 'supporter' : 'bid'

  let amount: number
  let payload: PendingPayload

  if (kind === 'bid') {
    const spotId = typeof b.spotId === 'string' ? b.spotId : ''
    const amountPounds = Number(b.amountGBP)
    const logoUrl = typeof b.logoUrl === 'string' ? b.logoUrl : ''
    const sponsorUrl = httpUrl(typeof b.sponsorUrl === 'string' ? b.sponsorUrl : null)
    if (typeof b.sponsorUrl === 'string' && b.sponsorUrl.trim() && !sponsorUrl) {
      return jsonError('Enter a valid http(s) website, or leave it blank.', 400)
    }
    if (!spotId || !Number.isFinite(amountPounds) || amountPounds <= 0) {
      return jsonError('Enter a valid bid amount.', 400)
    }
    const amountPence = poundsToPence(amountPounds)
    if (Math.abs(amountPounds * 100 - amountPence) > 0.001) {
      return jsonError('Bids can be in whole pence only.', 400)
    }
    if (!logoUrl || !isAllowedLogoUrl(logoUrl)) {
      return jsonError('Upload a logo to bid.', 400)
    }
    amount = depositForPence(amountPence)
    payload = {
      kind: 'bid',
      spotId,
      amountPence,
      sponsorName: name.slice(0, 80),
      email: email.toLowerCase(),
      sponsorUrl,
      logoUrl,
      printName: b.printName !== false,
      customerId: null,
    }
  } else {
    const tierId = typeof b.tierId === 'string' ? b.tierId : ''
    const tier = SUPPORTER_BY_ID[tierId]
    if (!tier) return jsonError('Unknown supporter tier.', 400)
    const logoUrl = typeof b.logoUrl === 'string' ? b.logoUrl : null
    if (tier.kind === 'logo') {
      if (!logoUrl || !isAllowedLogoUrl(logoUrl)) {
        return jsonError('Upload a logo for this tier.', 400)
      }
    }
    amount = tier.priceGBP * 100
    payload = {
      kind: 'supporter',
      tierId,
      name: name.slice(0, 80),
      email: email.toLowerCase(),
      logoUrl: tier.kind === 'logo' ? logoUrl : null,
      customerId: null,
    }
  }

  const customerId = await payments.ensureCustomer({ name, email })
  payload.customerId = customerId

  const intent = await payments.createPaymentIntent({
    amount,
    customerId,
    metadata: { kind },
  })

  await createPendingPayment({
    paymentIntentId: intent.paymentIntentId,
    kind,
    payload,
  })

  return Response.json({
    ok: true,
    mock: isMockPayments(),
    paymentIntentId: intent.paymentIntentId,
    clientSecret: isMockPayments() ? null : intent.clientSecret,
    publishableKey: isMockPayments() ? null : stripePublishableKey(),
    amount,
  })
}
