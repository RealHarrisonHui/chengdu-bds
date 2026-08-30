import { NextResponse } from 'next/server'
import {
  getSettings,
  listSponsorsForAdmin,
  setSponsorHidden,
  setSupporterHidden,
  updateSettings,
  winnersCsv,
  getAuctionState,
  seedDemoData,
} from '@/lib/store'
import { getPaymentLog, isMockPayments } from '@/lib/payments'
import { ADMIN_COOKIE, checkPassword, isAdmin, tokenFor } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ ok: false, message: 'Not authorised.' }, { status: 401 })
  }

  const url = new URL(req.url)
  if (url.searchParams.get('export') === 'csv') {
    return new NextResponse(winnersCsv(), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="jersey-sponsors.csv"',
      },
    })
  }

  return NextResponse.json({
    ok: true,
    sponsors: listSponsorsForAdmin(),
    settings: getSettings(),
    state: getAuctionState(),
    payments: getPaymentLog(),
    mockPayments: isMockPayments(),
  })
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const action = typeof body.action === 'string' ? body.action : ''

  // Login is the one action available before authentication.
  if (action === 'login') {
    const password = typeof body.password === 'string' ? body.password : ''
    if (!checkPassword(password)) {
      return NextResponse.json(
        { ok: false, message: 'Wrong password.' },
        { status: 401 },
      )
    }
    const res = NextResponse.json({ ok: true })
    res.cookies.set(ADMIN_COOKIE, tokenFor(password), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 12,
    })
    return res
  }

  if (action === 'logout') {
    const res = NextResponse.json({ ok: true })
    res.cookies.delete(ADMIN_COOKIE)
    return res
  }

  if (!(await isAdmin())) {
    return NextResponse.json({ ok: false, message: 'Not authorised.' }, { status: 401 })
  }

  switch (action) {
    // The takedown. Logos render instantly with no approval queue, so this is the
    // control that matters: one click and it's off the kit and the public page.
    case 'hideSponsor': {
      const id = String(body.id ?? '')
      const hidden = body.hidden !== false
      if (!setSponsorHidden(id, hidden)) {
        return NextResponse.json({ ok: false, message: 'Not found.' }, { status: 404 })
      }
      return NextResponse.json({ ok: true, state: getAuctionState() })
    }

    case 'hideSupporter': {
      const id = String(body.id ?? '')
      const hidden = body.hidden !== false
      if (!setSupporterHidden(id, hidden)) {
        return NextResponse.json({ ok: false, message: 'Not found.' }, { status: 404 })
      }
      return NextResponse.json({ ok: true, state: getAuctionState() })
    }

    case 'settings': {
      const patch: { closesAt?: string; goal?: number; auctionClosed?: boolean } = {}
      if (typeof body.closesAt === 'string') {
        const t = Date.parse(body.closesAt)
        if (Number.isNaN(t)) {
          return NextResponse.json(
            { ok: false, message: 'Invalid date.' },
            { status: 400 },
          )
        }
        patch.closesAt = new Date(t).toISOString()
      }
      if (typeof body.goalGBP === 'number' && body.goalGBP > 0) {
        patch.goal = Math.round(body.goalGBP * 100)
      }
      if (typeof body.auctionClosed === 'boolean') {
        patch.auctionClosed = body.auctionClosed
      }
      return NextResponse.json({
        ok: true,
        settings: updateSettings(patch),
        state: getAuctionState(),
      })
    }

    case 'seed': {
      if (process.env.NODE_ENV === 'production') {
        return NextResponse.json(
          { ok: false, message: 'Seeding is disabled in production.' },
          { status: 403 },
        )
      }
      seedDemoData()
      return NextResponse.json({ ok: true, state: getAuctionState() })
    }

    default:
      return NextResponse.json(
        { ok: false, message: 'Unknown action.' },
        { status: 400 },
      )
  }
}
