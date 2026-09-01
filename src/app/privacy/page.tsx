import Link from 'next/link'
import { CAMPAIGN } from '@/lib/config'
import { contactEmail } from '@/lib/runtime'

export const metadata = {
  title: `Privacy · ${CAMPAIGN.teamName}`,
  robots: { index: true, follow: true },
}

export default function PrivacyPage() {
  const contact = contactEmail()
  return (
    <main className="mx-auto max-w-lg px-4 py-10 sm:px-6">
      <Link href="/" className="text-sm text-muted hover:text-foreground">
        ← Back to the auction
      </Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">Privacy</h1>
      <p className="mt-2 text-sm text-muted">
        {CAMPAIGN.teamName} is the data controller for this site. We collect only what we
        need to run the auction, print the kit, and take payment.
      </p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed text-foreground">
        <h2 className="font-semibold">What we store</h2>
        <ul className="list-disc space-y-2 pl-5">
          <li>The name and logo you want printed, and an optional website.</li>
          <li>An email address so we can tell you if you are outbid, if you win, and before the kit goes to print.</li>
          <li>Payment details, held by Stripe — we store Stripe customer and payment ids, not card numbers.</li>
        </ul>

        <h2 className="font-semibold">Where it appears</h2>
        <p>
          Names and logos on winning spots are shown on this public site and printed on the
          kit. Emails are not public. Hidden entries stay in our records for accounting
          but vanish from the page and the print file.
        </p>

        <h2 className="font-semibold">How long</h2>
        <p>
          We keep bid and payment records for the season and as long as we need them for
          accounting. You can ask us to hide a logo from the public page at any time.
        </p>

        <h2 className="font-semibold">Cookies</h2>
        <p>
          The only cookie we set is an httpOnly session cookie for the organiser&apos;s
          admin page. We do not use analytics cookies.
        </p>

        {contact && (
          <>
            <h2 className="font-semibold">Your rights</h2>
            <p>
              To see, correct or delete the personal data we hold, email{' '}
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
