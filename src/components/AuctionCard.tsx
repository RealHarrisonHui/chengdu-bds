'use client'

/**
 * One card per spot, listing the bids on it.
 *
 * The earlier list showed a single row per spot, which hid the thing that actually drives
 * an auction: that other people are bidding. Showing the trail — who holds it, at what,
 * and who bid before them — is what makes a spot look contested rather than just priced.
 */

import { formatGBP } from '@/lib/config'
import { TIER_LABEL } from '@/lib/zones'
import type { BidHistoryEntry } from '@/lib/store/memory'
import type { SpotState } from '@/lib/types'

const TIER_STYLE: Record<string, string> = {
  marquee: 'bg-amber-100 text-amber-800',
  large: 'bg-red-100 text-red-800',
  medium: 'bg-sky-100 text-sky-800',
  small: 'bg-stone-100 text-stone-600',
}

export function AuctionCard({
  spot,
  bids,
  onSelect,
  onHover,
  active,
}: {
  spot: SpotState
  bids: BidHistoryEntry[]
  onSelect: (id: string) => void
  onHover?: (id: string | null) => void
  active?: boolean
}) {
  const disabled = !spot.sellable || spot.closed
  // Highest first: the card reads as a ranking, with the current holder on top.
  const sorted = [...bids].sort((a, b) => b.amount - a.amount)

  return (
    <article
      onMouseEnter={() => onHover?.(spot.zoneId)}
      onMouseLeave={() => onHover?.(null)}
      className={`overflow-hidden rounded-2xl border bg-surface transition ${
        active ? 'border-foreground/30 shadow-sm' : 'border-line'
      }`}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold tracking-tight">{spot.label}</h3>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${TIER_STYLE[spot.tier]}`}
          >
            {TIER_LABEL[spot.tier]}
          </span>
        </div>
        <span className="text-xs text-muted">
          {spot.sizeLabel}
          {!spot.sellable && spot.reservedNote ? ` · ${spot.reservedNote}` : ''}
        </span>
      </header>

      {sorted.length === 0 ? (
        // Unsold: the blurb is the pitch, so it earns the space a bid trail would take.
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="min-w-0">
            <p className="text-sm text-muted">{spot.blurb}</p>
            <p className="mt-1 text-xs text-muted">
              No bids yet — opening at {formatGBP(spot.floor)}
            </p>
          </div>
          <ClaimButton spot={spot} disabled={disabled} onSelect={onSelect} />
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {sorted.map((bid, i) => (
            <li
              key={bid.id}
              className="flex flex-wrap items-center gap-3 px-4 py-3"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-stone-100 text-xs font-bold text-stone-500">
                {bid.sponsorName.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {bid.sponsorName}
                </span>
                <span className="block text-xs text-muted">
                  {i === 0 ? 'Current holder' : 'Outbid'}
                </span>
              </span>
              <span className="text-right">
                <span className="nums block text-sm font-bold">
                  {formatGBP(bid.amount)}
                </span>
                <span className="block text-[11px] text-muted">
                  {i === 0 ? 'top bid' : 'earlier bid'}
                </span>
              </span>
              {i === 0 && (
                <ClaimButton
                  spot={spot}
                  disabled={disabled}
                  onSelect={onSelect}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}

function ClaimButton({
  spot,
  disabled,
  onSelect,
}: {
  spot: SpotState
  disabled: boolean
  onSelect: (id: string) => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => !disabled && onSelect(spot.zoneId)}
      className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-bold transition ${
        disabled
          ? 'cursor-not-allowed bg-stone-100 text-stone-400'
          : 'bg-foreground text-white hover:bg-stone-700'
      }`}
    >
      {spot.closed
        ? 'Closed'
        : !spot.sellable
          ? 'Reserved'
          : `Bid ${formatGBP(spot.minNextBid)}`}
    </button>
  )
}
