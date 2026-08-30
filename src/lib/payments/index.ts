/**
 * Payment provider boundary.
 *
 * Everything outside this module talks to the interface, never to a provider. That is
 * what makes the Stripe swap a single-file change later.
 *
 * The real flow this stands in for, following brandmymac's model:
 *   bid placed  → hold a deposit (20%, min £5)
 *   outbid      → release the hold automatically
 *   won         → capture the deposit, invoice the balance
 *
 * Before wiring real money: a club normally has to route sponsorship income through the
 * club's own account rather than a personal Stripe account, and whoever the club is
 * affiliated with will likely have an acceptable-sponsor policy. Both are decisions to
 * confirm off the back of this code, not code problems.
 */

import { randomUUID } from 'crypto'
import type { Pence } from '../types'

export type HoldId = string

export interface Bidder {
  name: string
  email: string
}

export interface PaymentProvider {
  readonly name: string
  hold(amount: Pence, bidder: Bidder): Promise<HoldId>
  capture(holdId: HoldId): Promise<void>
  release(holdId: HoldId): Promise<void>
}

export interface PaymentEvent {
  id: string
  kind: 'hold' | 'capture' | 'release'
  holdId: HoldId
  amount: Pence
  bidder?: Bidder
  at: string
}

const globalForPayments = globalThis as unknown as {
  __paymentLog?: PaymentEvent[]
}

function log(): PaymentEvent[] {
  if (!globalForPayments.__paymentLog) globalForPayments.__paymentLog = []
  return globalForPayments.__paymentLog
}

/**
 * Always succeeds. Records every event so the deposit → outbid → refund → win →
 * capture lifecycle is inspectable in /admin without touching real money.
 */
class MockProvider implements PaymentProvider {
  readonly name = 'mock'

  async hold(amount: Pence, bidder: Bidder): Promise<HoldId> {
    const holdId = `mock_${randomUUID()}`
    log().unshift({
      id: randomUUID(),
      kind: 'hold',
      holdId,
      amount,
      bidder,
      at: new Date().toISOString(),
    })
    return holdId
  }

  async capture(holdId: HoldId): Promise<void> {
    const held = log().find((e) => e.holdId === holdId && e.kind === 'hold')
    log().unshift({
      id: randomUUID(),
      kind: 'capture',
      holdId,
      amount: held?.amount ?? 0,
      at: new Date().toISOString(),
    })
  }

  async release(holdId: HoldId): Promise<void> {
    const held = log().find((e) => e.holdId === holdId && e.kind === 'hold')
    log().unshift({
      id: randomUUID(),
      kind: 'release',
      holdId,
      amount: held?.amount ?? 0,
      at: new Date().toISOString(),
    })
  }
}

export const payments: PaymentProvider = new MockProvider()

export function getPaymentLog(): PaymentEvent[] {
  return log().slice(0, 100)
}

export function isMockPayments(): boolean {
  return payments.name === 'mock'
}
