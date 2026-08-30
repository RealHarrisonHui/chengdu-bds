'use client'

/**
 * Inline stats strip above the headline.
 *
 * rankbid leads with live numbers rather than a progress card, and it works because the
 * numbers are social proof: money already committed, spots already gone.
 *
 * The money and the spot count live in `HeroGoalMeter` directly below the headline, so this
 * strip deliberately does *not* repeat them — it carries the two things the meter has no
 * room for: how many bids have landed, and how long is left. Three separate printings of
 * "£90 raised" in one hero reads as a bug, not as emphasis.
 */

import type { AuctionState } from '@/lib/types'
import { useCountdown } from './useAuction'

export function HeroStats({
  totals,
  closesAt,
  closed,
}: {
  totals: AuctionState['totals']
  closesAt: string
  closed: boolean
}) {
  const t = useCountdown(closesAt)

  const items: Array<{ value: string; label: string; tone?: 'money' | 'urgent' }> = [
    { value: String(totals.bidCount), label: totals.bidCount === 1 ? 'bid' : 'bids' },
  ]

  if (closed || !t) {
    items.push({ value: 'Closed', label: 'bidding' })
  } else if (t.days > 0) {
    items.push({ value: `${t.days}d ${t.hours}h`, label: 'left', tone: t.urgent ? 'urgent' : undefined })
  } else {
    items.push({
      value: `${String(t.hours).padStart(2, '0')}:${String(t.minutes).padStart(2, '0')}:${String(t.seconds).padStart(2, '0')}`,
      label: 'left',
      tone: 'urgent',
    })
  }

  return (
    <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              item.tone === 'money'
                ? 'bg-emerald-500'
                : item.tone === 'urgent'
                  ? 'bg-amber-500'
                  : 'bg-stone-300'
            }`}
            aria-hidden
          />
          <b className="nums font-bold">{item.value}</b>
          <span className="text-muted">{item.label}</span>
        </span>
      ))}
    </div>
  )
}
