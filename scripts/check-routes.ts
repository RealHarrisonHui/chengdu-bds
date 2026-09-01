/**
 * Route-handler integration checks.
 *
 * The store suites cover the store. This covers the layer above it — the API routes and
 * the page — because making the store async meant every caller had to await it, and a
 * missed await is invisible to the type checker in a JSON response body (it serialises
 * as `{}` rather than failing).
 *
 * Runs the real handler functions against whatever backend is configured, so it is
 * meaningful with or without Supabase.
 */

import { loadEnvConfig } from '@next/env'
import { assertDestructiveTargetAllowed } from './guard'

loadEnvConfig(process.cwd())

let failures = 0
let checks = 0

function check(label: string, ok: boolean, detail = '') {
  checks++
  console.log(ok ? `  ok    ${label}` : `  FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

/**
 * Smallest valid PNG as a data URL.
 *
 * Bids now require artwork, so the happy-path posts below have to carry some. The route
 * only checks that a logo URL is present — the bytes were validated by /api/upload when it
 * produced the URL — so a 1x1 pixel is enough.
 */
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='

function post(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function main() {
  const { storeBackend, __resetDb } = await import('../src/lib/store')
  console.log(`\nroutes (backend: ${storeBackend}):`)

  // Same host-based guard as check:supabase — this calls __resetDb() twice.
  assertDestructiveTargetAllowed('check:routes')
  await __resetDb()

  const auction = await import('../src/app/api/auction/route')
  const bids = await import('../src/app/api/bids/route')
  const supporters = await import('../src/app/api/supporters/route')
  const intent = await import('../src/app/api/payments/intent/route')

  async function paidBid(body: Record<string, unknown>) {
    const started = await intent.POST(
      post('http://localhost/api/payments/intent', {
        kind: 'bid',
        acceptedTerms: true,
        name: body.sponsorName,
        ...body,
      }),
    )
    const startedJson = await started.json()
    if (!started.ok || !startedJson.ok) {
      return { status: started.status, json: startedJson }
    }
    const placed = await bids.POST(
      post('http://localhost/api/bids', {
        paymentIntentId: startedJson.paymentIntentId,
      }),
    )
    return { status: placed.status, json: await placed.json() }
  }

  async function paidSupporter(body: Record<string, unknown>) {
    const started = await intent.POST(
      post('http://localhost/api/payments/intent', {
        kind: 'supporter',
        acceptedTerms: true,
        ...body,
      }),
    )
    const startedJson = await started.json()
    if (!started.ok || !startedJson.ok) {
      return { status: started.status, json: startedJson }
    }
    const placed = await supporters.POST(
      post('http://localhost/api/supporters', {
        paymentIntentId: startedJson.paymentIntentId,
      }),
    )
    return { status: placed.status, json: await placed.json() }
  }

  // --- GET /api/auction ----------------------------------------------------
  // Typed as the base Response: each handler returns its own NextResponse<T> shape, and
  // this variable is reused across all of them. Only status, headers and json() are read.
  const res: Response = await auction.GET()
  check('GET /api/auction is 200', res.status === 200, `${res.status}`)
  let json = await res.json()
  check('auction state has spots', Array.isArray(json.spots) && json.spots.length > 0)
  check('auction state has history', Array.isArray(json.history))
  check('totals are numbers, not promises', typeof json.totals?.raised === 'number')
  check('no-store cache header', res.headers.get('cache-control') === 'no-store')

  // --- POST /api/bids (charge first, then insert) --------------------------
  let placed = await paidBid({
    spotId: 'chest-centre',
    amountGBP: 30,
    sponsorName: 'Route Test Co',
    email: 'route@example.com',
    logoUrl: TINY_PNG,
  })
  json = placed.json
  check('POST /api/bids accepts a valid bid', placed.status === 200 && json.ok === true, JSON.stringify(json).slice(0, 160))
  check(
    'bid response embeds resolved auction state',
    typeof json.state?.totals?.raised === 'number',
    JSON.stringify(json.state).slice(0, 120),
  )
  check('bid response reports the new high bid', json.state?.spots?.find((s: { zoneId: string }) => s.zoneId === 'chest-centre')?.highBid === 3000)
  check('bid stores the payment intent on the row', typeof json.bid?.holdId === 'string' && json.bid.holdId.length > 0)

  placed = await paidBid({
    spotId: 'chest-centre',
    amountGBP: 30,
    sponsorName: 'Too Low Co',
    email: 'low@example.com',
    logoUrl: TINY_PNG,
  })
  json = placed.json
  check('POST /api/bids rejects a bid at the same amount', placed.status === 400 && json.code === 'too_low')

  placed = await paidBid({ spotId: 'chest-centre', amountGBP: 50, sponsorName: 'X', email: 'not-an-email', logoUrl: TINY_PNG })
  check('intent rejects a bad email', placed.status === 400)

  placed = await paidBid({ spotId: 'chest-centre', amountGBP: 30.001, sponsorName: 'X', email: 'a@b.co', logoUrl: TINY_PNG })
  check('intent rejects sub-penny amounts', placed.status === 400)

  placed = await paidBid({ spotId: 'nope', amountGBP: 50, sponsorName: 'X', email: 'a@b.co', logoUrl: TINY_PNG })
  check('POST /api/bids 404s an unknown spot', placed.status === 404, `${placed.status}`)

  placed = await paidBid({ spotId: 'back-lower', amountGBP: 50, sponsorName: 'No Logo Co', email: 'a@b.co' })
  check('intent rejects a bid with no logo', placed.status === 400, `${placed.status}`)

  placed = await paidBid({
    spotId: 'sleeve-left', amountGBP: 20, sponsorName: 'WORDMARK LTD',
    email: 'w@b.co', logoUrl: TINY_PNG, printName: false,
  })
  json = placed.json
  check(
    'printName:false is stored and surfaced on the leader',
    json.state?.spots?.find((s: { zoneId: string }) => s.zoneId === 'sleeve-left')?.leader
      ?.printName === false,
  )

  placed = await paidBid({
    spotId: 'flank-left', amountGBP: 20, sponsorName: 'Plain Mark',
    email: 'p@b.co', logoUrl: TINY_PNG,
  })
  json = placed.json
  check(
    'printName defaults to true when omitted',
    json.state?.spots?.find((s: { zoneId: string }) => s.zoneId === 'flank-left')?.leader
      ?.printName === true,
  )

  // --- POST /api/supporters ------------------------------------------------
  placed = await paidSupporter({
    tierId: 'name',
    name: 'Route Supporter',
    email: 'sup@example.com',
  })
  json = placed.json
  check('POST /api/supporters accepts a valid tier', placed.status === 200 && json.ok === true)
  check(
    'supporter response embeds resolved auction state',
    typeof json.state?.totals?.raised === 'number',
  )
  check(
    'supporter appears in the returned state',
    json.state?.supporters?.some((s: { name: string }) => s.name === 'Route Supporter'),
  )

  placed = await paidSupporter({ tierId: 'nope', name: 'X', email: 'a@b.co' })
  check('POST /api/supporters rejects an unknown tier', placed.status === 400)

  placed = await paidSupporter({
    tierId: 'logo',
    name: 'No Art Ltd',
    email: 'logo@example.com',
  })
  check('logo-tier supporter is rejected without artwork', placed.status === 400)

  // --- the page ------------------------------------------------------------
  // A server component that forgot to await the store would throw or render a promise;
  // calling it is the cheapest way to prove the initial payload resolves.
  const page = await import('../src/app/page')
  // Home takes no props, so call it with none rather than asserting a fake argument.
  const element = await page.default()
  const initial = (element as { props: { initial: { totals: { raised: number } } } }).props
    .initial
  check('page resolves initial auction state', typeof initial?.totals?.raised === 'number')
  check('page initial state includes history', Array.isArray((initial as unknown as { history: unknown[] }).history))

  await __resetDb()

  console.log(
    failures === 0
      ? `\nAll ${checks} route checks passed.`
      : `\n${failures} of ${checks} checks failed.`,
  )
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error('\nRoute checks errored:', err instanceof Error ? err.stack : err)
  process.exit(1)
})
