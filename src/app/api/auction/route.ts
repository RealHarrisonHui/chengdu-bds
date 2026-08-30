import { NextResponse } from 'next/server'
import { getAuctionState, getBidHistory } from '@/lib/store'

export const dynamic = 'force-dynamic'

/** Live auction state: every spot, the totals, the deadline. */
export async function GET() {
  return NextResponse.json(
    {
      ...getAuctionState(),
      history: getBidHistory(undefined, 30),
    },
    { headers: { 'cache-control': 'no-store' } },
  )
}
