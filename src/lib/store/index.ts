/**
 * Store facade.
 *
 * Reads from Supabase when credentials exist, otherwise from the in-memory store so the
 * site runs immediately with no setup. Both implement the same behaviour — the SQL in
 * supabase/migrations/0001_init.sql mirrors src/lib/store/memory.ts — so switching
 * backends is a change here and nowhere else.
 *
 * Every function is async regardless of backend. The in-memory store is synchronous and
 * could have been exposed as such, but then this facade would have two different shapes
 * and every caller would need to know which backend it got. One async interface means
 * callers are written once and the choice stays invisible to them.
 */

import type {
  AuctionState,
  Pence,
  PaymentEventKind,
  PendingPayload,
  PendingStatus,
  Supporter,
} from '../types'
import { assertPersistentStore } from '../runtime'
import { hasSupabase } from './client'
import * as memory from './memory'
import * as supabase from './supabase'

export { hasSupabase }
export type {
  PlaceBidInput,
  BidHistoryEntry,
  PaymentEventRow,
  SettingsResult,
} from './memory'

/** Which backend is live. Surfaced in /admin so the store in use is never a guess. */
export const storeBackend: 'supabase' | 'memory' = hasSupabase ? 'supabase' : 'memory'

type PlaceBidInput = memory.PlaceBidInput
type BidHistoryEntry = memory.BidHistoryEntry
type PaymentEventRow = memory.PaymentEventRow
type SettingsResult = memory.SettingsResult

export function placeBid(input: PlaceBidInput) {
  return hasSupabase ? supabase.placeBid(input) : memory.placeBid(input)
}

export async function attachHold(bidId: string, holdId: string): Promise<void> {
  if (hasSupabase) return supabase.attachHold(bidId, holdId)
  memory.attachHold(bidId, holdId)
}

export async function getAuctionState(): Promise<AuctionState> {
  assertPersistentStore()
  return hasSupabase ? supabase.getAuctionState() : memory.getAuctionState()
}

export async function getBidHistory(
  spotId?: string,
  limit = 50,
): Promise<BidHistoryEntry[]> {
  return hasSupabase
    ? supabase.getBidHistory(spotId, limit)
    : memory.getBidHistory(spotId, limit)
}

export async function addSupporter(input: {
  tierId: string
  name: string
  logoUrl?: string | null
  email: string
}): Promise<{ ok: true; supporter: Supporter } | { ok: false; message: string }> {
  return hasSupabase ? supabase.addSupporter(input) : memory.addSupporter(input)
}

export async function listSponsorsForAdmin() {
  return hasSupabase ? supabase.listSponsorsForAdmin() : memory.listSponsorsForAdmin()
}

export async function setSponsorHidden(id: string, hidden: boolean): Promise<boolean> {
  return hasSupabase
    ? supabase.setSponsorHidden(id, hidden)
    : memory.setSponsorHidden(id, hidden)
}

export async function setSupporterHidden(id: string, hidden: boolean): Promise<boolean> {
  return hasSupabase
    ? supabase.setSupporterHidden(id, hidden)
    : memory.setSupporterHidden(id, hidden)
}

export async function getSettings() {
  return hasSupabase ? supabase.getSettings() : memory.getSettings()
}

/**
 * Update campaign settings.
 *
 * Returns the settings plus any deposits the call made collectable — see SettingsResult.
 * The annotation is explicit because the two backends reach the same shape by different
 * routes, and without it the facade would silently widen to a union.
 */
export async function updateSettings(patch: {
  closesAt?: string
  goal?: Pence
  auctionClosed?: boolean
}): Promise<SettingsResult> {
  return hasSupabase ? supabase.updateSettings(patch) : memory.updateSettings(patch)
}

export async function recordPaymentEvent(e: {
  bidId?: string | null
  kind: PaymentEventKind
  amount: Pence
  provider: string
  holdId: string | null
}): Promise<void> {
  if (hasSupabase) return supabase.recordPaymentEvent(e)
  memory.recordPaymentEvent(e)
}

export async function listPaymentEvents(limit = 100): Promise<PaymentEventRow[]> {
  return hasSupabase ? supabase.listPaymentEvents(limit) : memory.listPaymentEvents(limit)
}

export async function winnersCsv(): Promise<string> {
  return hasSupabase ? supabase.winnersCsv() : memory.winnersCsv()
}

export async function seedDemoData(): Promise<void> {
  return hasSupabase ? supabase.seedDemoData() : memory.seedDemoData()
}

/** Test-only reset. */
export async function __resetDb(): Promise<void> {
  return hasSupabase ? supabase.__resetDb() : memory.__resetDb()
}

export async function listSupportersForAdmin() {
  return hasSupabase
    ? supabase.listSupportersForAdmin()
    : memory.listSupportersForAdmin()
}

export async function getBidByHoldId(holdId: string) {
  return hasSupabase ? supabase.getBidByHoldId(holdId) : memory.getBidByHoldId(holdId)
}

export async function createPendingPayment(input: {
  paymentIntentId: string
  kind: 'bid' | 'supporter'
  payload: PendingPayload
}) {
  return hasSupabase
    ? supabase.createPendingPayment(input)
    : memory.createPendingPayment(input)
}

export async function getPendingByIntent(paymentIntentId: string) {
  return hasSupabase
    ? supabase.getPendingByIntent(paymentIntentId)
    : memory.getPendingByIntent(paymentIntentId)
}

export async function markPending(paymentIntentId: string, status: PendingStatus) {
  return hasSupabase
    ? supabase.markPending(paymentIntentId, status)
    : memory.markPending(paymentIntentId, status)
}

export async function consumeRateLimit(
  key: string,
  max: number,
  windowMs: number,
): Promise<boolean> {
  return hasSupabase
    ? supabase.consumeRateLimit(key, max, windowMs)
    : memory.consumeRateLimit(key, max, windowMs)
}
