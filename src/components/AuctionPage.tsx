'use client'

/**
 * Page layout.
 *
 * A single narrow centered column, stacked: stats and headline, then the shirt with its
 * clickable pins, then the auction list, supporter tiers and the FAQ. The earlier
 * two-column split put the shirt and the spot list side by side, which meant the 3D
 * preview — the reason anyone stays on the page — was never bigger than half the screen.
 *
 * Section widths widen as the content gets denser (760px hero, 900px auction), which keeps
 * the headline tight while giving bid trails room to breathe.
 */

import dynamic from 'next/dynamic'
import { useMemo, useState } from 'react'
import { CAMPAIGN, formatGBP } from '@/lib/config'
import { SUPPORTER_TIERS } from '@/lib/zones'
import type { KitVariant } from '@/lib/zones'
import type { BidHistoryEntry } from '@/lib/store/memory'
import { AuctionCard } from './AuctionCard'
import { BidDialog } from './BidDialog'
import { Faq } from './Faq'
import { HeroStats } from './HeroStats'
import { GoalMeter, HeroGoalMeter } from './Progress'
import { HowItWorks } from './HowItWorks'
import { SiteNav } from './SiteNav'
import { useAuction, type LiveAuction } from './useAuction'

// The viewer pulls in three.js, so keep it out of the initial bundle and off the
// server — WebGL has no meaning during SSR.
const KitViewer = dynamic(
  () => import('./kit/KitViewer').then((m) => m.KitViewer),
  {
    ssr: false,
    loading: () => (
      <div className="mx-auto flex aspect-square w-full max-w-[620px] items-center justify-center text-sm text-muted">
        Loading the kit…
      </div>
    ),
  },
)

export function AuctionPage({ initial }: { initial: LiveAuction }) {
  const { state, apply, stale } = useAuction(initial)
  const [variant, setVariant] = useState<KitVariant>('outfield')
  const [selected, setSelected] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)

  const selectedSpot = useMemo(
    () => state.spots.find((s) => s.zoneId === selected) ?? null,
    [state.spots, selected],
  )

  const visibleSupporters = state.supporters.filter((s) => !s.hidden)

  // Contested spots first, then by opening price, so the list reads as a ranking.
  const ranked = useMemo(
    () =>
      [...state.spots].sort((a, b) => {
        const av = a.highBid ?? -1
        const bv = b.highBid ?? -1
        if (av !== bv) return bv - av
        return b.floor - a.floor
      }),
    [state.spots],
  )

  // Bid history arrives as one flat list; the cards each want just their own spot's bids.
  const bidsBySpot = useMemo(() => {
    const map = new Map<string, BidHistoryEntry[]>()
    for (const entry of state.history) {
      const list = map.get(entry.spotId)
      if (list) list.push(entry)
      else map.set(entry.spotId, [entry])
    }
    return map
  }, [state.history])

  return (
    <>
      <SiteNav />

      {/* Alternating bands.
          Each top-level section paints full-bleed and holds its own vertical padding, so
          the tone runs edge to edge while the content stays in its max-width column. The
          hero and the kit stage share one band deliberately: they're a single unit, and a
          seam between the headline and the shirt it describes would read as a mistake. */}
      <main className="flex-1">
        <section className="bg-background pb-8 pt-10 sm:pt-14">
          <div className="mx-auto w-full max-w-[760px] px-4 text-center">
          <HeroStats
            totals={state.totals}
            closesAt={state.closesAt}
            closed={state.auctionClosed}
          />

          <h1 className="mt-5 text-[34px] font-black leading-[1.08] tracking-tight sm:text-[44px]">
            Put your logo on{' '}
            <span className="relative whitespace-nowrap">
              our kit
              <span
                className="absolute inset-x-0 -bottom-0.5 h-[6px] -skew-x-6 bg-red-400/45"
                aria-hidden
              />
            </span>
            .
          </h1>

          {/* The 46ch cap is for phones. At 15px the sentence measures 436px against that
              cap's 435px, so it wrapped by less than a pixel — the cap is lifted from `sm`
              up, where the 760px section leaves it plenty of room to sit on one line. */}
          <p className="mx-auto mt-4 max-w-[46ch] text-[15px] leading-relaxed text-muted sm:max-w-none">
            Win a spot, and your logo is on the shirt we play in all season.
          </p>

          <HeroGoalMeter totals={state.totals} />
          </div>

          {/* The stage. Same band as the hero, so no seam between the pitch and the shirt.
              KitViewer's own canvas clear colour is matched to --background, which is why
              this pair sits on the untinted band rather than the tinted one. */}
          <div className="mx-auto mt-8 w-full max-w-[620px] px-4">
            <KitViewer
              spots={state.spots}
              variant={variant}
              onVariantChange={setVariant}
              onZoneClick={setSelected}
              focusZoneId={hovered}
              className="aspect-square w-full"
            />
            <p className="mt-2 text-center text-xs text-muted">
              Drag to rotate. Pins show the current price — dashed outlines on the shirt
              are still free. One spot covers both the outfield and keeper kit.
              {stale ? ' · reconnecting…' : ''}
            </p>
          </div>
        </section>

        <section id="auction" className="scroll-mt-20 bg-band py-14 sm:py-16">
          <div className="mx-auto w-full max-w-[900px] px-4">
          <h2
            id="spots"
            className="scroll-mt-20 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            The auction, live.
          </h2>
          <p className="mt-1.5 text-sm text-muted">
            Every placement, sorted by the highest bid. Get outbid, bid again.
          </p>

          <div className="mt-6 grid gap-3">
            {ranked.map((spot) => (
              <AuctionCard
                key={spot.zoneId}
                spot={spot}
                bids={bidsBySpot.get(spot.zoneId) ?? []}
                onSelect={setSelected}
                onHover={setHovered}
                active={hovered === spot.zoneId}
              />
            ))}
          </div>

          <div className="mt-8">
            <GoalMeter totals={state.totals} />
          </div>
          </div>
        </section>

        <HowItWorks />

        {/* Supporter tier. Local businesses alone are unlikely to reach £1,500, so this
            is the route in for families, alumni and mates. */}
        <section id="support" className="scroll-mt-20 bg-band py-14 sm:py-16">
          <div className="mx-auto w-full max-w-[900px] px-4">
          <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Not a business? Chip in anyway
          </h2>
          <p className="mt-1.5 text-sm text-muted">
            Fixed price, no bidding, no limit on how many people can join.
          </p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {SUPPORTER_TIERS.map((tier) => (
              <a
                key={tier.id}
                href={`/support?tier=${tier.id}`}
                className="rounded-2xl border border-line bg-surface p-5 transition hover:border-foreground/30 hover:shadow-sm"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold">{tier.label}</span>
                  <span className="nums shrink-0 font-bold">
                    {formatGBP(tier.priceGBP * 100)}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-muted">{tier.blurb}</p>
              </a>
            ))}
          </div>

          {visibleSupporters.length > 0 && (
            <div className="mt-6">
              <h3 className="text-sm font-semibold">
                Supporter wall ({visibleSupporters.length})
              </h3>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {visibleSupporters.map((s) => (
                  <span
                    key={s.id}
                    className="rounded-full border border-line bg-surface px-3 py-1 text-xs"
                  >
                    {s.name}
                  </span>
                ))}
              </div>
            </div>
          )}
          </div>
        </section>

        <Faq />
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto max-w-[900px] px-4 py-8 text-xs leading-relaxed text-muted">
          <p>
            {CAMPAIGN.teamName} · Win a spot and your logo is printed on the kit as shown
            in the preview. The club vets sponsors and every placement has to satisfy our
            league&apos;s kit rules; if a spot can&apos;t be printed as sold we&apos;ll
            move it or refund you. Sponsorship income is handled through the club&apos;s
            own account.
          </p>
        </div>
      </footer>

      {selectedSpot && (
        <BidDialog
          spot={selectedSpot}
          onClose={() => setSelected(null)}
          onBid={apply}
        />
      )}
    </>
  )
}
