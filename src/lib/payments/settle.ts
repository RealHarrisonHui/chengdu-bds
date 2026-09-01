/**
 * Side effects that follow closing the auction: invoice the remaining 80% and email
 * each winner. Shared by the admin "close" action and the cron that fires when the
 * last spot's clock hits zero.
 */

import { afterResponse } from '../runtime'
import { emailWinner } from '../email'
import { invoiceBalance } from './index'
import { ZONE_BY_ID } from '../zones'
import type { WonBid } from '../types'

export async function settleWinners(won: WonBid[]): Promise<void> {
  for (const winner of won) {
    await invoiceBalance(winner)
    if (winner.email) {
      const remaining = Math.max(0, winner.totalAmount - winner.amount)
      const spotLabel = ZONE_BY_ID[winner.spotId]?.label ?? winner.spotId
      afterResponse(() =>
        emailWinner({
          to: winner.email!,
          name: winner.name ?? 'there',
          spotLabel,
          total: winner.totalAmount,
          remaining,
        }),
      )
    }
  }
}
