import { getAuctionState, updateSettings } from '@/lib/store'
import { settleWinners } from '@/lib/payments/settle'
import { jsonError } from '@/lib/runtime'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Close the auction once every remaining spot's clock has elapsed.
 *
 * Vercel Cron hits this every five minutes with `Authorization: Bearer $CRON_SECRET`.
 * The admin checkbox remains the manual override.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (secret) {
    const header = req.headers.get('authorization')
    if (header !== `Bearer ${secret}`) {
      return jsonError('Not authorised.', 401)
    }
  } else if (process.env.NODE_ENV === 'production') {
    return jsonError('CRON_SECRET is not set.', 503)
  }

  const state = await getAuctionState()
  if (state.auctionClosed) {
    return Response.json({ ok: true, closed: true, already: true })
  }

  const stillOpen = state.spots.some((s) => s.sellable && !s.closed)
  if (stillOpen) {
    return Response.json({ ok: true, closed: false })
  }

  const { won } = await updateSettings({ auctionClosed: true })
  await settleWinners(won)
  return Response.json({ ok: true, closed: true, winners: won.length })
}
