/**
 * How it works.
 *
 * The three steps between "nice shirt" and "my logo is on it". Sits above the supporter
 * tiers deliberately: the auction is the main path, and someone who has just scrolled past
 * the 3D kit needs the rules before they'll bid, not after they've been offered the £5
 * alternative.
 *
 * Every number here is read from config and the zone list rather than written into the
 * prose. Hardcoding "seven spots" or "£2 increments" is how copy ends up contradicting the
 * auction it describes — the zone list has already been edited once and would have left
 * stale numbers behind.
 */

import { CAMPAIGN, formatGBP } from '@/lib/config'
import { MIN_INCREMENT_GBP, SELLABLE_ZONES } from '@/lib/zones'

const SIZE_COUNT = new Set(SELLABLE_ZONES.map((z) => z.tier)).size
const CHEAPEST = Math.min(...SELLABLE_ZONES.map((z) => z.floorGBP))

const STEPS: Array<{ title: string; body: string }> = [
  {
    title: 'Pick your spot',
    body: `${SELLABLE_ZONES.length} placements in ${SIZE_COUNT} sizes, priced by how big they are and how often they end up in a photo. Opening prices start at ${formatGBP(CHEAPEST * 100)} — click any spot on the shirt to see what it costs right now.`,
  },
  {
    title: 'Win the bid',
    body: `The highest bid when the clock runs out takes the spot. Raises go up in steps of at least ${formatGBP(MIN_INCREMENT_GBP * 100)}, and a bid in the last ${CAMPAIGN.antiSnipeMinutes} minutes pushes that spot's deadline out by ${CAMPAIGN.antiSnipeMinutes} more, so nothing gets sniped at the buzzer.`,
  },
  {
    title: 'Your logo goes on the kit',
    body: `We print it on both the outfield and the keeper shirt — one spot covers both — and we wear them all season. The 3D preview shows the real position and size, so what you see is what gets printed.`,
  },
]

export function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-20 bg-background py-14 sm:py-16">
      <div className="mx-auto w-full max-w-[900px] px-4">
        <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
          How it works
        </h2>

        {/* An ordered list, so the numbering is in the markup rather than only in the
            badges — a screen reader announces "1 of 3" without the decorative circles. */}
        <ol className="mt-6 space-y-6">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-4 sm:gap-5">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-foreground text-sm font-bold text-white"
                aria-hidden
              >
                {i + 1}
              </span>
              <div>
                <h3 className="font-semibold leading-9">{step.title}</h3>
                <p className="mt-0.5 max-w-[62ch] text-sm leading-relaxed text-muted">
                  {step.body}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
