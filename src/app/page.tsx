import { AuctionPage } from '@/components/AuctionPage'
import { getAuctionState, getBidHistory } from '@/lib/store'

// Auction state changes constantly, so never prerender this.
export const dynamic = 'force-dynamic'

export default async function Home() {
  // Both hit the same backend; in parallel so a Postgres round trip isn't paid twice.
  const [state, history] = await Promise.all([
    getAuctionState(),
    getBidHistory(undefined, 30),
  ])
  return <AuctionPage initial={{ ...state, history }} />
}
