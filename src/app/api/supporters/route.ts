import { NextResponse } from 'next/server'
import { addSupporter, getAuctionState } from '@/lib/store'
import { payments } from '@/lib/payments'
import { SUPPORTER_BY_ID } from '@/lib/zones'

export const dynamic = 'force-dynamic'

/** Fixed-price supporter tier. No bidding — first come, unlimited. */
export async function POST(req: Request) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, message: 'Malformed request.' }, { status: 400 })
  }

  const b = body as Record<string, unknown>
  const tierId = typeof b.tierId === 'string' ? b.tierId : ''
  const name = typeof b.name === 'string' ? b.name : ''
  const email = typeof b.email === 'string' ? b.email : ''
  const logoUrl = typeof b.logoUrl === 'string' ? b.logoUrl : null

  const tier = SUPPORTER_BY_ID[tierId]
  if (!tier) {
    return NextResponse.json(
      { ok: false, message: 'Unknown supporter tier.' },
      { status: 400 },
    )
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
    return NextResponse.json(
      { ok: false, message: 'Enter a valid email address.' },
      { status: 400 },
    )
  }

  const result = await addSupporter({ tierId, name, logoUrl, email })
  if (!result.ok) {
    return NextResponse.json(result, { status: 400 })
  }

  // Supporter tiers are paid in full up front, so hold and capture together.
  try {
    const holdId = await payments.hold(result.supporter.amount, {
      name: result.supporter.name,
      email,
    })
    await payments.capture(holdId)
  } catch {
    // Non-fatal with the mock provider; visible in the payment log.
  }

  return NextResponse.json({
    ok: true,
    supporter: result.supporter,
    state: await getAuctionState(),
  })
}
