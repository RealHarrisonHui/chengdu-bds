'use client'

import { CAMPAIGN, formatGBP } from '@/lib/config'
import type { AuctionState } from '@/lib/types'

/** Goal thermometer. The £1,500 is the point of the exercise, so it leads. */
export function GoalMeter({ totals }: { totals: AuctionState['totals'] }) {
  const pct = Math.min(100, totals.percent)
  return (
    <div className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <div className="nums text-3xl font-bold tracking-tight">
            {formatGBP(totals.raised)}
          </div>
          <div className="mt-1 text-sm text-muted">
            of {formatGBP(totals.goal)} target
          </div>
        </div>
        <div className="text-right text-sm text-muted">
          <div className="nums text-lg font-bold">{totals.percent}%</div>
          <div>
            {totals.spotsSold}/{totals.spotsTotal} spots claimed
          </div>
        </div>
      </div>

      <div
        className="mt-4 h-3 overflow-hidden rounded-full bg-stone-200"
        role="progressbar"
        aria-valuenow={totals.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Fundraising progress"
      >
        <div
          className="h-full rounded-full bg-gradient-to-r from-red-500 to-amber-400 transition-[width] duration-700"
          style={{ width: `${pct}%` }}
        />
      </div>

      <p className="mt-3 text-sm text-muted">{CAMPAIGN.goalBlurb}</p>
    </div>
  )
}

/**
 * Compact version for directly under the headline.
 *
 * Same numbers as `GoalMeter`, but a strip rather than a card: at the top of the page the
 * money is the hook, so it needs to read in one glance without a bordered box competing
 * with the shirt below it. Deliberately narrow and centred — a full-width hairline bar
 * reads as a loading indicator, not a fundraise.
 *
 * `percent` is uncapped in the label and clamped in the bar, so passing the target shows
 * as "goal passed · 140%" with the bar simply full.
 */
export function HeroGoalMeter({ totals }: { totals: AuctionState['totals'] }) {
  const pct = Math.min(100, totals.percent)
  const passed = totals.percent >= 100

  return (
    <div className="mx-auto mt-6 max-w-[19rem] sm:max-w-sm">
      <div className="flex items-baseline justify-between gap-3">
        <span className="nums text-xl font-bold tracking-tight sm:text-2xl">
          {formatGBP(totals.raised)}
          <span className="ml-1.5 text-[13px] font-normal text-muted sm:text-sm">
            raised
          </span>
        </span>
        <span className="text-[13px] text-muted sm:text-sm">
          {passed ? 'goal passed · ' : `of ${formatGBP(totals.goal)} · `}
          <strong className="nums font-semibold text-foreground">
            {totals.percent}%
          </strong>
        </span>
      </div>

      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-stone-200/80 ring-1 ring-inset ring-black/[0.06]"
        role="progressbar"
        aria-valuenow={totals.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Fundraising progress"
      >
        <div
          className="h-full rounded-full bg-gradient-to-r from-red-500 to-amber-400 transition-[width] duration-700"
          style={{ width: `${pct}%` }}
        />
      </div>

      <p className="mt-2 text-[12px] text-muted">
        {totals.spotsSold}/{totals.spotsTotal} spots claimed · {CAMPAIGN.goalBlurbShort}
      </p>
    </div>
  )
}
