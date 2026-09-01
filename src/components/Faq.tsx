/**
 * Questions & Answers.
 *
 * Native <details> rather than a JS accordion: it's keyboard accessible and searchable by
 * the browser's own find-in-page for free. The legal footing that used to live only in the
 * footer disclaimer is now one of the answers, where someone deciding whether to bid will
 * actually read it.
 */

import { CAMPAIGN, formatGBP } from '@/lib/config'
import { MIN_INCREMENT_GBP } from '@/lib/zones'

const QA: Array<{ q: string; a: string }> = [
  {
    q: 'What am I actually buying?',
    a: `A printed logo placement on our match kit for the season — on both the outfield and keeper shirt, since one spot covers both. The 3D preview shows the real position and size, so what you see is what gets printed.`,
  },
  {
    q: 'How does the bidding work?',
    a: `Each spot has an opening price and goes to the highest bid when the clock runs out. Bids go up in steps of at least ${formatGBP(MIN_INCREMENT_GBP * 100)}. A bid in the last ${CAMPAIGN.antiSnipeMinutes} minutes pushes that spot's deadline out by ${CAMPAIGN.antiSnipeMinutes} more, so nothing gets sniped at the buzzer.`,
  },
  {
    q: 'What happens if I get outbid?',
    a: 'Your deposit is refunded (typically 5–10 working days) and your logo comes off the preview. You are free to bid again on the same spot or any other one.',
  },
  {
    q: 'Where does the money go?',
    a: `${CAMPAIGN.goalBlurb} Sponsorship income is handled through the club's own account, not a personal one.`,
  },
  {
    q: 'Not a business — can I still help?',
    a: 'Yes. The supporter tiers are fixed price with no bidding and no limit on how many people can join, so a name in the collar or a small logo on the hem is open to families, alumni and mates.',
  },
  {
    q: 'Who decides what appears on the kit?',
    a: 'The club does. If you win a spot, your logo goes on the shirt as shown in the preview — that is the commitment. What we keep final say over is who we take money from: we vet sponsors, and every placement has to satisfy our league\'s kit rules. In the rare case a spot cannot be printed as sold, we will move it or refund you rather than quietly drop it.',
  },
]

export function Faq() {
  return (
    <section id="faq" className="scroll-mt-20 bg-background py-14 sm:py-16">
      <div className="mx-auto w-full max-w-[780px] px-4">
        <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
          Questions &amp; Answers
        </h2>
        <div className="mt-5 divide-y divide-line border-y border-line">
          {QA.map(({ q, a }) => (
            <details key={q} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-sm font-semibold">
                {q}
                <span
                  className="shrink-0 text-lg leading-none text-muted transition group-open:rotate-45"
                  aria-hidden
                >
                  +
                </span>
              </summary>
              <p className="pb-4 text-sm leading-relaxed text-muted">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
