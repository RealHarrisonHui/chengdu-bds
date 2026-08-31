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

import type { AuctionState, Pence, Supporter } from '../types'
import { hasSupabase } from './client'
import * as memory from './memory'
import * as supabase from './supabase'

export { hasSupabase }
export type { PlaceBidInput, BidHistoryEntry } from './memory'

/** Which backend is live. Surfaced in /admin so the store in use is never a guess. */
export const storeBackend: 'supabase' | 'memory' = hasSupabase ? 'supabase' : 'memory'

type PlaceBidInput = memory.PlaceBidInput
type BidHistoryEntry = memory.BidHistoryEntry

export function placeBid(input: PlaceBidInput) {
  return hasSupabase ? supabase.placeBid(input) : memory.placeBid(input)
}

export async function attachHold(bidId: string, holdId: string): Promise<void> {
  if (hasSupabase) return supabase.attachHold(bidId, holdId)
  memory.attachHold(bidId, holdId)
}

export async function getAuctionState(): Promise<AuctionState> {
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

export async function updateSettings(patch: {
  closesAt?: string
  goal?: Pence
  auctionClosed?: boolean
}) {
  return hasSupabase ? supabase.updateSettings(patch) : memory.updateSettings(patch)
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
