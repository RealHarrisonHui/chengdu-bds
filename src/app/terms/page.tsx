import Link from 'next/link'
import { CAMPAIGN, formatGBP } from '@/lib/config'
import { contactEmail } from '@/lib/runtime'

export const metadata = {
  title: `Terms · ${CAMPAIGN.teamName}`,
  robots: { index: true, follow: true },
}

export default function TermsPage() {
  const contact = contactEmail()
  return (
    <main className="mx-auto max-w-lg px-4 py-10 sm:px-6">
      <Link href="/" className="text-sm text-muted hover:text-foreground">
        ← Back to the auction
      </Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">Terms of sale</h1>
      <p className="mt-2 text-sm text-muted">
        These terms cover bids and supporter contributions for the {CAMPAIGN.teamName} kit
        auction. They are written for this campaign, not as a general shop.
      </p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed text-foreground">
        <h2 className="font-semibold">What you are buying</h2>
        <p>
          A printed logo or name on our match kit for the season, on both the outfield and
          keeper shirt. The 3D preview is the placement and size we will print. The club
          vets sponsors and every placement has to satisfy our league&apos;s kit rules. If
          a won spot cannot be printed as sold, we will move it or refund you rather than
          quietly drop it.
        </p>

        <h2 className="font-semibold">Deposits and the remaining balance</h2>
        <p>
          A {Math.round(CAMPAIGN.depositRate * 100)}% deposit (minimum{' '}
          {formatGBP(CAMPAIGN.depositMinGBP * 100)}) is charged when you bid. If you are
          outbid, that deposit is refunded automatically — card refunds typically take 5–10
          working days. If you win, the deposit counts towards the total and we send a
          Stripe invoice for the remaining 80%, due within 14 days.
        </p>
        <p>
          Supporter tiers are charged in full when you pay. They are not bids and are not
          refunded if the auction later closes short of its goal.
        </p>

        <h2 className="font-semibold">Who takes the money</h2>
        <p>
          Sponsorship income is handled through the club&apos;s own account, not a personal
          one. Card payments are processed by Stripe.
        </p>

        <h2 className="font-semibold">Who appears on the kit</h2>
        <p>
          The club has final say. We may hide a logo from the public page and the print
          file if it breaks these terms, league rules, or the law. A hidden winning bid
          still counts towards the fundraising total unless we refund it.
        </p>

        {contact && (
          <>
            <h2 className="font-semibold">Contact</h2>
            <p>
              Questions:{' '}
              <a className="underline" href={`mailto:${contact}`}>
                {contact}
              </a>
              .
            </p>
          </>
        )}
      </section>
    </main>
  )
}
