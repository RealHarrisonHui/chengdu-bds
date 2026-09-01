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
import Link from 'next/link'
import { useCallback, useMemo, useState } from 'react'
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
import { TryOnDialog, type TryOnDraft } from './TryOnDialog'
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
  const [hovered, setHovered] = useState<string | null>(null)

  /**
   * Which dialog is open, and for which spot.
   *
   * One piece of state rather than a zone id plus a mode flag, because the kind is decided
   * at click time and then has to stay put: the try-on dialog can hand over to the bid form
   * for the same spot, and that must not depend on try-on mode still being on.
   */
  const [dialog, setDialog] = useState<
    { kind: 'bid' | 'tryOn'; zoneId: string } | null
  >(null)

  /** Try-on mode: clicking a spot previews rather than bids. */
  const [tryOnMode, setTryOnMode] = useState(false)

  /**
   * Free try-ons, keyed by zone, so several spots can be tried at once.
   *
   * Lives only in this tab — see TryOnDialog. Nothing is uploaded until an actual bid.
   */
  const [tryOns, setTryOns] = useState<Map<string, TryOnDraft>>(new Map())

  /**
   * Replace one zone's try-on, releasing the blob URL it displaces.
   *
   * Revoked here, on the explicit user action, rather than in an effect cleanup keyed on the
   * URL. That pattern looks tidier but breaks under React StrictMode, which mounts effects
   * twice in development: the first cleanup would revoke a URL the second mount cannot
   * recreate, leaving a dead image. (useKitTexture carries a note about the same hazard.)
   * URLs still held at page teardown are freed with the document.
   */
  const applyTryOn = useCallback((draft: TryOnDraft) => {
    setTryOns((prev) => {
      const previous = prev.get(draft.zoneId)
      // Same zone, new artwork: release the URL being displaced.
      if (previous && previous.url !== draft.url) {
        URL.revokeObjectURL(previous.url)
      }
      const next = new Map(prev)
      next.set(draft.zoneId, draft)
      return next
    })
  }, [])

  const clearTryOn = useCallback((zoneId: string) => {
    setTryOns((prev) => {
      const previous = prev.get(zoneId)
      if (!previous) return prev
      URL.revokeObjectURL(previous.url)
      const next = new Map(prev)
      next.delete(zoneId)
      return next
    })
  }, [])

  /**
   * Turning the mode off clears every try-on.
   *
   * Deliberate: with previews left on the shirt while the mode is off, the model would be
   * showing artwork nobody bought next to a spot list saying otherwise. The mode owns its
   * previews, so switching it off returns the kit to the real auction.
   */
  const toggleTryOnMode = useCallback((on: boolean) => {
    setTryOnMode(on)
    if (!on) {
      setTryOns((prev) => {
        for (const draft of prev.values()) URL.revokeObjectURL(draft.url)
        return new Map()
      })
    }
  }, [])

  /** What the texture draws on top of the live auction. */
  const previews = useMemo(
    () =>
      [...tryOns.values()].map((d) => ({
        zoneId: d.zoneId,
        logoUrl: d.url,
        name: d.name,
      })),
    [tryOns],
  )

  const dialogSpot = useMemo(
    () => state.spots.find((s) => s.zoneId === dialog?.zoneId) ?? null,
    [state.spots, dialog],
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
              // The mode decides what a spot click means, which is why the flag lives here
              // rather than inside the viewer.
              onZoneClick={(zoneId) =>
                setDialog({ kind: tryOnMode ? 'tryOn' : 'bid', zoneId })
              }
              focusZoneId={hovered}
              previews={previews}
              tryOnMode={tryOnMode}
              onTryOnModeChange={toggleTryOnMode}
              className="aspect-square w-full"
            />
            {/* The caption tracks the mode, because in try-on mode the prices on the pins
                are no longer what a click is about. */}
            <p className="mt-2 text-center text-xs text-muted">
              {tryOnMode ? (
                <>
                  Try-on mode is on — click any spot to see your logo or name there, free.
                  Nothing is saved, and turning it off clears the shirt.
                </>
              ) : (
                <>
                  Pins show the current price — dashed outlines on the shirt are still free.
                  One spot covers both the outfield and keeper kit. Want to see your logo on
                  it first? Use{' '}
                  <button
                    type="button"
                    onClick={() => toggleTryOnMode(true)}
                    className="font-semibold text-foreground underline decoration-line underline-offset-2 hover:decoration-foreground"
                  >
                    Try it free
                  </button>{' '}
                  above the shirt.
                </>
              )}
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
                onSelect={(zoneId) => setDialog({ kind: 'bid', zoneId })}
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
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            <Link href="/terms" className="hover:text-foreground">
              Terms
            </Link>
            <Link href="/privacy" className="hover:text-foreground">
              Privacy
            </Link>
          </p>
        </div>
      </footer>

      {dialogSpot && dialog?.kind === 'bid' && (
        <BidDialog
          spot={dialogSpot}
          onClose={() => setDialog(null)}
          onBid={apply}
          // A try-on always carries artwork, so this is present whenever the visitor
          // previewed this particular zone. A draft with no name is one where "my logo
          // already includes my brand name" was ticked, so that choice carries over rather
          // than being asked a second time.
          initialLogo={(() => {
            const draft = tryOns.get(dialogSpot.zoneId)
            if (!draft) return undefined
            return {
              url: draft.url,
              file: draft.file,
              nameInLogo: draft.name === null,
            }
          })()}
        />
      )}

      {dialogSpot && dialog?.kind === 'tryOn' && (
        <TryOnDialog
          spot={dialogSpot}
          initial={tryOns.get(dialogSpot.zoneId) ?? null}
          onClose={() => setDialog(null)}
          onApply={applyTryOn}
          onClear={() => {
            clearTryOn(dialogSpot.zoneId)
            setDialog(null)
          }}
          // Hand over to the real form for the same spot. The try-on stays on the shirt, so
          // the artwork is already there when the bid dialog opens.
          onBid={() => setDialog({ kind: 'bid', zoneId: dialogSpot.zoneId })}
        />
      )}
    </>
  )
}
