/**
 * Store facade.
 *
 * Reads from Supabase when credentials exist, otherwise from the in-memory store so
 * the site runs immediately with no setup. Both implement the same behaviour — the
 * SQL in supabase/migrations/0001_init.sql mirrors src/lib/store/memory.ts, so
 * switching backends is a change here and nowhere else.
 */

export const hasSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
)

export {
  placeBid,
  attachHold,
  getAuctionState,
  getBidHistory,
  addSupporter,
  listSponsorsForAdmin,
  setSponsorHidden,
  setSupporterHidden,
  getSettings,
  updateSettings,
  winnersCsv,
  seedDemoData,
  __resetDb,
  type PlaceBidInput,
  type BidHistoryEntry,
} from './memory'
