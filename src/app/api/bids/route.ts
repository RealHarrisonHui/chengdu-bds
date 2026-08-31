import { NextResponse } from 'next/server'
import { attachHold, getAuctionState, placeBid } from '@/lib/store'
import { payments } from '@/lib/payments'
import { poundsToPence } from '@/lib/config'

export const dynamic = 'force-dynamic'

/**
 * Place a bid.
 *
 * Validation lives in the store (and, on Supabase, inside place_bid()) rather than
 * here, so concurrent bids on the same spot cannot interleave a stale read with a
 * write. This route handles shape-checking and the payment hold only.
 */
export async function POST(req: Request) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(
      { ok: false, code: 'invalid', message: 'Malformed request.' },
      { status: 400 },
    )
  }

  const b = body as Record<string, unknown>
  const spotId = typeof b.spotId === 'string' ? b.spotId : ''
  const amountPounds = Number(b.amountGBP)
  const sponsorName = typeof b.sponsorName === 'string' ? b.sponsorName : ''
  const email = typeof b.email === 'string' ? b.email : ''
  const sponsorUrl = typeof b.sponsorUrl === 'string' ? b.sponsorUrl : null
  const logoUrl = typeof b.logoUrl === 'string' ? b.logoUrl : null
  // Defaults to printing the name: that is the safe reading of a missing preference, and it
  // matches the column default in supabase/migrations/0002_print_name.sql.
  const printName = b.printName !== false

  if (!spotId || !Number.isFinite(amountPounds) || amountPounds <= 0) {
    return NextResponse.json(
      { ok: false, code: 'invalid', message: 'Enter a valid bid amount.' },
      { status: 400 },
    )
  }
  // Reject sub-penny amounts rather than silently rounding someone's money.
  const amount = poundsToPence(amountPounds)
  if (Math.abs(amountPounds * 100 - amount) > 0.001) {
    return NextResponse.json(
      { ok: false, code: 'invalid', message: 'Bids can be in whole pence only.' },
      { status: 400 },
    )
  }
  // Artwork is required, and enforced here rather than only in the form. A logo-less bid
  // would leave the club with a won spot it cannot print as previewed, and the dialog's
  // gating is trivially bypassable by posting directly.
  if (!logoUrl) {
    return NextResponse.json(
      { ok: false, code: 'invalid', message: 'Upload a logo to bid.' },
      { status: 400 },
    )
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
    return NextResponse.json(
      { ok: false, code: 'invalid', message: 'Enter a valid email address.' },
      { status: 400 },
    )
  }

  const result = await placeBid({
    spotId,
    amount,
    sponsorName,
    sponsorUrl,
    logoUrl,
    email,
    printName,
  })

  if (!result.ok) {
    const status =
      result.code === 'not_found'
        ? 404
        : result.code === 'too_low' || result.code === 'invalid'
          ? 400
          : 409
    return NextResponse.json(result, { status })
  }

  // Hold the deposit after the bid is safely recorded. If this throws the bid still
  // stands — the alternative (holding first) risks charging someone for a bid that
  // then loses a race, which is worse.
  try {
    const holdId = await payments.hold(result.bid.depositAmount, {
      name: sponsorName,
      email,
    })
    await attachHold(result.bid.id, holdId)
  } catch {
    // Deliberately non-fatal; surfaced in /admin via the payment log.
  }

  return NextResponse.json({
    ...result,
    state: await getAuctionState(),
  })
}
