/**
 * Payment provider boundary.
 *
 * Callers talk to this module, never to Stripe. That is what keeps the mock usable in
 * tests and on a laptop, and the live path a single file (`stripe.ts`).
 *
 * Live flow, following the club's decision rather than Stripe's 7-day authorisation:
 *   bid placed     → charge the deposit now
 *   outbid         → refund that charge
 *   won            → Stripe Invoice for the remaining 80%
 *   supporter tier → charge in full up front
 */

import { randomUUID } from 'crypto'
import { recordPaymentEvent } from '../store'
import { stripeEnabled } from '../runtime'
import type { Pence, WonBid } from '../types'
import { StripeProvider } from './stripe'
import { CAMPAIGN } from '../config'
import { ZONE_BY_ID } from '../zones'

export type HoldId = string

export interface Bidder {
  name: string
  email: string
}

export interface ChargeInfo {
  id: string
  amount: Pence
  paid: boolean
  status: string
  customerId: string | null
  metadata: Record<string, string>
}

export interface PaymentProvider {
  readonly name: 'mock' | 'stripe'
  ensureCustomer(bidder: Bidder): Promise<string>
  createPaymentIntent(opts: {
    amount: Pence
    customerId: string
    metadata: Record<string, string>
  }): Promise<{ clientSecret: string; paymentIntentId: string }>
  retrievePaymentIntent(id: string): Promise<ChargeInfo>
  refund(chargeId: string, amount: Pence): Promise<void>
  createAndSendInvoice(opts: {
    customerId: string
    amount: Pence
    description: string
    metadata: Record<string, string>
  }): Promise<string>
}

const mockIntents = new Map<string, ChargeInfo>()

class MockProvider implements PaymentProvider {
  readonly name = 'mock' as const

  async ensureCustomer(): Promise<string> {
    return `cus_mock_${randomUUID()}`
  }

  async createPaymentIntent(opts: {
    amount: Pence
    customerId: string
    metadata: Record<string, string>
  }): Promise<{ clientSecret: string; paymentIntentId: string }> {
    const id = `mock_${randomUUID()}`
    mockIntents.set(id, {
      id,
      amount: opts.amount,
      paid: true,
      status: 'succeeded',
      customerId: opts.customerId,
      metadata: opts.metadata,
    })
    return { clientSecret: `secret_${id}`, paymentIntentId: id }
  }

  async retrievePaymentIntent(id: string): Promise<ChargeInfo> {
    const existing = mockIntents.get(id)
    if (existing) return existing
    return {
      id,
      amount: 0,
      paid: false,
      status: 'requires_payment_method',
      customerId: null,
      metadata: {},
    }
  }

  async refund(): Promise<void> {}

  async createAndSendInvoice(): Promise<string> {
    return `in_mock_${randomUUID()}`
  }
}

export const payments: PaymentProvider = stripeEnabled()
  ? new StripeProvider()
  : new MockProvider()

export function isMockPayments(): boolean {
  return payments.name === 'mock'
}

async function settle(
  kind: 'charge' | 'refund' | 'invoice',
  amount: Pence,
  holdId: HoldId | null,
  bidId: string | null,
  run: () => Promise<HoldId | void>,
): Promise<HoldId | null> {
  let ref = holdId
  try {
    const produced = await run()
    if (typeof produced === 'string') ref = produced
  } catch (err) {
    console.error(
      `[payments] ${kind} failed for ${holdId ?? '(none)'} on bid ${bidId ?? '(none)'}:`,
      err instanceof Error ? err.message : err,
    )
    return null
  }
  await recordPaymentEvent({
    bidId,
    kind,
    amount,
    provider: payments.name,
    holdId: ref,
  })
  return ref
}

export async function refundCharge(
  holdId: string | null,
  amount: Pence,
  bidId: string | null,
): Promise<void> {
  if (!holdId) return
  await settle('refund', amount, holdId, bidId, () => payments.refund(holdId, amount))
}

/**
 * Invoice the remaining 80% after a win. The deposit was already captured at bid time.
 * A zero remainder (should not happen under the current deposit rules) is a no-op.
 */
export async function invoiceBalance(winner: WonBid): Promise<void> {
  const remaining = winner.totalAmount - winner.amount
  if (remaining <= 0) return

  let customerId = winner.customerId ?? null
  if (!customerId && winner.email) {
    customerId = await payments.ensureCustomer({
      name: winner.name ?? 'Sponsor',
      email: winner.email,
    })
  }
  if (!customerId) {
    console.error(
      `[payments] cannot invoice bid ${winner.bidId}: no Stripe customer and no email`,
    )
    return
  }

  const spot = winner.spotId ? ZONE_BY_ID[winner.spotId] : undefined
  const description = `${CAMPAIGN.teamName} kit — remaining balance for ${spot?.label ?? 'a spot'}`

  await settle('invoice', remaining, null, winner.bidId, () =>
    payments.createAndSendInvoice({
      customerId: customerId!,
      amount: remaining,
      description,
      metadata: {
        bidId: winner.bidId,
        spotId: winner.spotId ?? '',
      },
    }),
  )
}

export async function recordCharge(
  holdId: string,
  amount: Pence,
  bidId: string | null,
): Promise<void> {
  await recordPaymentEvent({
    bidId,
    kind: 'charge',
    amount,
    provider: payments.name,
    holdId,
  })
}
