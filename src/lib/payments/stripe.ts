/**
 * Stripe payment provider.
 *
 * Deposits are charged immediately (authorisations expire in ~7 days; this auction runs
 * for weeks). Outbid → refund that PaymentIntent. Win → a Stripe Invoice for the remaining
 * 80%, emailed to the bidder.
 *
 * Instantiated lazily so a missing key during `next build` does not crash the import.
 */

import Stripe from 'stripe'
import type { Bidder, ChargeInfo, PaymentProvider } from './index'
import type { Pence } from '../types'
import { CAMPAIGN } from '../config'

let cached: Stripe | null = null

export function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set.')
  if (!cached) cached = new Stripe(key)
  return cached
}

function asMetadata(meta: Record<string, string>): Stripe.MetadataParam {
  return meta
}

export class StripeProvider implements PaymentProvider {
  readonly name = 'stripe' as const

  async ensureCustomer(bidder: Bidder): Promise<string> {
    const stripe = stripeClient()
    const existing = await stripe.customers.list({ email: bidder.email, limit: 1 })
    if (existing.data[0]) {
      const id = existing.data[0].id
      if (bidder.name && existing.data[0].name !== bidder.name) {
        await stripe.customers.update(id, { name: bidder.name })
      }
      return id
    }
    const created = await stripe.customers.create({
      email: bidder.email,
      name: bidder.name,
      metadata: { campaign: CAMPAIGN.teamName },
    })
    return created.id
  }

  async createPaymentIntent(opts: {
    amount: Pence
    customerId: string
    metadata: Record<string, string>
  }): Promise<{ clientSecret: string; paymentIntentId: string }> {
    const intent = await stripeClient().paymentIntents.create({
      amount: opts.amount,
      currency: 'gbp',
      customer: opts.customerId,
      // Capture now. A hold would expire before this auction closes.
      capture_method: 'automatic',
      automatic_payment_methods: { enabled: true },
      metadata: asMetadata(opts.metadata),
      description: `${CAMPAIGN.teamName} kit auction deposit`,
    })
    if (!intent.client_secret) {
      throw new Error('Stripe did not return a client secret.')
    }
    return { clientSecret: intent.client_secret, paymentIntentId: intent.id }
  }

  async retrievePaymentIntent(id: string): Promise<ChargeInfo> {
    const intent = await stripeClient().paymentIntents.retrieve(id)
    const customer =
      typeof intent.customer === 'string'
        ? intent.customer
        : intent.customer && !('deleted' in intent.customer && intent.customer.deleted)
          ? intent.customer.id
          : null
    return {
      id: intent.id,
      amount: intent.amount,
      paid: intent.status === 'succeeded',
      status: intent.status,
      customerId: customer,
      metadata: (intent.metadata ?? {}) as Record<string, string>,
    }
  }

  async refund(chargeId: string, amount: Pence): Promise<void> {
    await stripeClient().refunds.create({
      payment_intent: chargeId,
      amount,
      reason: 'requested_by_customer',
    })
  }

  async createAndSendInvoice(opts: {
    customerId: string
    amount: Pence
    description: string
    metadata: Record<string, string>
  }): Promise<string> {
    const stripe = stripeClient()
    const invoice = await stripe.invoices.create({
      customer: opts.customerId,
      collection_method: 'send_invoice',
      days_until_due: 14,
      auto_advance: false,
      metadata: asMetadata(opts.metadata),
      description: opts.description,
    })
    if (!invoice.id) throw new Error('Stripe did not return an invoice id.')
    await stripe.invoiceItems.create({
      customer: opts.customerId,
      invoice: invoice.id,
      amount: opts.amount,
      currency: 'gbp',
      description: opts.description,
    })
    await stripe.invoices.finalizeInvoice(invoice.id)
    await stripe.invoices.sendInvoice(invoice.id)
    return invoice.id
  }
}

export function constructWebhookEvent(rawBody: string, signature: string): Stripe.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not set.')
  return stripeClient().webhooks.constructEvent(rawBody, signature, secret)
}
