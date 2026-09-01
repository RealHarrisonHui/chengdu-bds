/**
 * Turn a succeeded PaymentIntent into a bid or a supporter row.
 *
 * Shared by POST /api/bids, POST /api/supporters and the Stripe webhook. The browser and
 * the webhook both call this for the same charge; `place_bid` is idempotent on hold_id
 * and pending_payments.status is the other lock, so a double fire cannot double-charge.
 *
 * Payment is confirmed *before* the insert. If the insert then loses the race (too_low),
 * the charge is refunded immediately rather than leaving an unpaid leader on the kit.
 */

import {
  addSupporter,
  getAuctionState,
  getBidByHoldId,
  getPendingByIntent,
  markPending,
  placeBid,
} from '../store'
import { payments, recordCharge, refundCharge } from './index'
import { emailBidReceived, emailOutbid, emailSupporter } from '../email'
import { afterResponse } from '../runtime'
import { depositForPence } from '../config'
import { SUPPORTER_BY_ID, ZONE_BY_ID } from '../zones'
import type { AuctionState, BidResult, PendingPayload, Supporter } from '../types'

export type FulfillOk =
  | { ok: true; kind: 'bid'; result: Extract<BidResult, { ok: true }>; state: AuctionState }
  | { ok: true; kind: 'supporter'; supporter: Supporter; state: AuctionState }

export type FulfillErr = {
  ok: false
  status: number
  code?: string
  message: string
  minNextBid?: number
}

export type FulfillResult = FulfillOk | FulfillErr

export async function fulfillCharge(paymentIntentId: string): Promise<FulfillResult> {
  const pending = await getPendingByIntent(paymentIntentId)
  if (!pending) {
    return { ok: false, status: 404, message: 'That payment was not started here.' }
  }

  if (pending.status === 'refunded') {
    return {
      ok: false,
      status: 409,
      code: 'too_low',
      message: 'That payment was refunded because the bid no longer led.',
    }
  }

  if (pending.status === 'consumed') {
    return replay(pending.payload, paymentIntentId)
  }

  const charge = await payments.retrievePaymentIntent(paymentIntentId)
  if (!charge.paid) {
    return {
      ok: false,
      status: 402,
      message: 'Payment has not completed yet. Confirm the card payment and try again.',
    }
  }

  if (pending.payload.kind === 'bid') {
    return fulfillBid(pending.payload, paymentIntentId, charge.amount)
  }
  return fulfillSupporter(pending.payload, paymentIntentId, charge.amount)
}

async function replay(
  payload: PendingPayload,
  paymentIntentId: string,
): Promise<FulfillResult> {
  const state = await getAuctionState()
  if (payload.kind === 'bid') {
    const bid = await getBidByHoldId(paymentIntentId)
    if (!bid) {
      return { ok: false, status: 409, message: 'Payment was recorded but the bid is missing.' }
    }
    return {
      ok: true,
      kind: 'bid',
      result: { ok: true, bid, displaced: null },
      state,
    }
  }
  const supporter = state.supporters.find(
    (s) => s.name === payload.name && s.tierId === payload.tierId,
  )
  if (!supporter) {
    return {
      ok: false,
      status: 409,
      message: 'Payment was recorded but the supporter row is missing.',
    }
  }
  return { ok: true, kind: 'supporter', supporter, state }
}

async function fulfillBid(
  payload: Extract<PendingPayload, { kind: 'bid' }>,
  paymentIntentId: string,
  charged: number,
): Promise<FulfillResult> {
  const expected = depositForPence(payload.amountPence)
  if (charged !== expected) {
    await refundCharge(paymentIntentId, charged, null)
    await markPending(paymentIntentId, 'refunded')
    return {
      ok: false,
      status: 400,
      message: 'The charged deposit does not match this bid. It has been refunded.',
    }
  }

  const result = await placeBid({
    spotId: payload.spotId,
    amount: payload.amountPence,
    sponsorName: payload.sponsorName,
    sponsorUrl: payload.sponsorUrl,
    logoUrl: payload.logoUrl,
    email: payload.email,
    printName: payload.printName,
    holdId: paymentIntentId,
    stripeCustomerId: payload.customerId,
  })

  if (!result.ok) {
    await refundCharge(paymentIntentId, expected, null)
    await markPending(paymentIntentId, 'refunded')
    return {
      ok: false,
      status:
        result.code === 'too_low' || result.code === 'invalid'
          ? 400
          : result.code === 'not_found'
            ? 404
            : 409,
      code: result.code,
      message:
        result.code === 'too_low'
          ? 'Someone bid higher while you were paying. Your deposit has been refunded.'
          : result.message,
      minNextBid: result.minNextBid,
    }
  }

  await markPending(paymentIntentId, 'consumed')
  await recordCharge(paymentIntentId, expected, result.bid.id)

  if (result.displaced) {
    await refundCharge(
      result.displaced.holdId,
      result.displaced.amount,
      result.displaced.bidId,
    )
    const displacedEmail = result.displaced.email
    const displacedName = result.displaced.name
    const spotLabel = ZONE_BY_ID[payload.spotId]?.label ?? payload.spotId
    if (displacedEmail) {
      afterResponse(() =>
        emailOutbid({
          to: displacedEmail,
          name: displacedName ?? 'there',
          spotLabel,
          amount: result.displaced!.totalAmount ?? result.displaced!.amount,
        }),
      )
    }
  }

  const spotLabel = ZONE_BY_ID[payload.spotId]?.label ?? payload.spotId
  afterResponse(() =>
    emailBidReceived({
      to: payload.email,
      name: payload.sponsorName,
      spotLabel,
      amount: payload.amountPence,
      deposit: expected,
    }),
  )

  return {
    ok: true,
    kind: 'bid',
    result,
    state: await getAuctionState(),
  }
}

async function fulfillSupporter(
  payload: Extract<PendingPayload, { kind: 'supporter' }>,
  paymentIntentId: string,
  charged: number,
): Promise<FulfillResult> {
  const tier = SUPPORTER_BY_ID[payload.tierId]
  if (!tier) {
    await refundCharge(paymentIntentId, charged, null)
    await markPending(paymentIntentId, 'refunded')
    return { ok: false, status: 400, message: 'Unknown supporter tier.' }
  }
  const expected = tier.priceGBP * 100
  if (charged !== expected) {
    await refundCharge(paymentIntentId, charged, null)
    await markPending(paymentIntentId, 'refunded')
    return {
      ok: false,
      status: 400,
      message: 'The charged amount does not match this tier. It has been refunded.',
    }
  }

  const added = await addSupporter({
    tierId: payload.tierId,
    name: payload.name,
    logoUrl: payload.logoUrl,
    email: payload.email,
  })
  if (!added.ok) {
    await refundCharge(paymentIntentId, expected, null)
    await markPending(paymentIntentId, 'refunded')
    return { ok: false, status: 400, message: added.message }
  }

  await markPending(paymentIntentId, 'consumed')
  await recordCharge(paymentIntentId, expected, null)
  afterResponse(() =>
    emailSupporter({ to: payload.email, name: payload.name, amount: expected }),
  )

  return {
    ok: true,
    kind: 'supporter',
    supporter: added.supporter,
    state: await getAuctionState(),
  }
}
