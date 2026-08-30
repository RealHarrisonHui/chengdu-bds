import { AuctionPage } from '@/components/AuctionPage'
import { getAuctionState, getBidHistory } from '@/lib/store'

// Auction state changes constantly, so never prerender this.
export const dynamic = 'force-dynamic'

export default function Home() {
  const initial = {
    ...getAuctionState(),
    history: getBidHistory(undefined, 30),
  }
  return <AuctionPage initial={initial} />
}
