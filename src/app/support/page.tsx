import Link from 'next/link'
import { SupportForm } from '@/components/SupportForm'

export const dynamic = 'force-dynamic'

export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ tier?: string }>
}) {
  const { tier } = await searchParams

  return (
    <main className="mx-auto max-w-lg px-4 py-10 sm:px-6">
      <Link
        href="/"
        className="text-sm text-muted hover:text-foreground"
      >
        ← Back to the auction
      </Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-foreground">
        Support the team
      </h1>
      <p className="mt-2 text-sm text-muted">
        Fixed price, no bidding. Every contribution goes to training fees, kit and
        registration so nobody on the team has to pay to play.
      </p>
      <div className="mt-6">
        <SupportForm initialTier={tier} />
      </div>
    </main>
  )
}
