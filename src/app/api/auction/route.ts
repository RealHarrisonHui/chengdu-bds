import { NextResponse } from 'next/server'
import { getAuctionState, getBidHistory } from '@/lib/store'

export const dynamic = 'force-dynamic'

/** Live auction state: every spot, the totals, the deadline. */
export async function GET() {
  try {
    const [state, history] = await Promise.all([
      getAuctionState(),
      getBidHistory(undefined, 30),
    ])
    return NextResponse.json(
      { ...state, history },
      { headers: { 'cache-control': 'no-store' } },
    )
  } catch (err) {
    // This is polled every 5s by every open tab, so a database blip must not return an
    // HTML error page — useAuction would fail to parse it and flag the client stale
    // without ever surfacing the cause.
    console.error('[api/auction] state read failed', err)
    return NextResponse.json(
      { ok: false, message: 'Auction state is temporarily unavailable.' },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    )
  }
}
