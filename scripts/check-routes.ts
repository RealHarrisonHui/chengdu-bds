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

  // --- GET /api/auction ----------------------------------------------------
  // Typed as the base Response: each handler returns its own NextResponse<T> shape, and
  // this variable is reused across all of them. Only status, headers and json() are read.
  let res: Response = await auction.GET()
  check('GET /api/auction is 200', res.status === 200, `${res.status}`)
  let json = await res.json()
  check('auction state has spots', Array.isArray(json.spots) && json.spots.length > 0)
  check('auction state has history', Array.isArray(json.history))
  check('totals are numbers, not promises', typeof json.totals?.raised === 'number')
  check('no-store cache header', res.headers.get('cache-control') === 'no-store')

  // --- POST /api/bids ------------------------------------------------------
  res = await bids.POST(
    post('http://localhost/api/bids', {
      spotId: 'chest-centre',
      amountGBP: 30,
      sponsorName: 'Route Test Co',
      email: 'route@example.com',
    }),
  )
  json = await res.json()
  check('POST /api/bids accepts a valid bid', res.status === 200 && json.ok === true, JSON.stringify(json).slice(0, 160))
  // The await-shaped bug this exists to catch: an un-awaited state would serialise as {}.
  check(
    'bid response embeds resolved auction state',
    typeof json.state?.totals?.raised === 'number',
    JSON.stringify(json.state).slice(0, 120),
  )
  check('bid response reports the new high bid', json.state?.spots?.find((s: { zoneId: string }) => s.zoneId === 'chest-centre')?.highBid === 3000)

  res = await bids.POST(
    post('http://localhost/api/bids', {
      spotId: 'chest-centre',
      amountGBP: 30,
      sponsorName: 'Too Low Co',
      email: 'low@example.com',
    }),
  )
  json = await res.json()
  check('POST /api/bids rejects a bid at the same amount', res.status === 400 && json.code === 'too_low')

  res = await bids.POST(post('http://localhost/api/bids', { spotId: 'chest-centre', amountGBP: 50, sponsorName: 'X', email: 'not-an-email' }))
  check('POST /api/bids rejects a bad email', res.status === 400)

  res = await bids.POST(post('http://localhost/api/bids', { spotId: 'chest-centre', amountGBP: 30.001, sponsorName: 'X', email: 'a@b.co' }))
  check('POST /api/bids rejects sub-penny amounts', res.status === 400)

  res = await bids.POST(post('http://localhost/api/bids', { spotId: 'nope', amountGBP: 50, sponsorName: 'X', email: 'a@b.co' }))
  check('POST /api/bids 404s an unknown spot', res.status === 404, `${res.status}`)

  // --- POST /api/supporters ------------------------------------------------
  res = await supporters.POST(
    post('http://localhost/api/supporters', {
      tierId: 'name',
      name: 'Route Supporter',
      email: 'sup@example.com',
    }),
  )
  json = await res.json()
  check('POST /api/supporters accepts a valid tier', res.status === 200 && json.ok === true)
  check(
    'supporter response embeds resolved auction state',
    typeof json.state?.totals?.raised === 'number',
  )
  check(
    'supporter appears in the returned state',
    json.state?.supporters?.some((s: { name: string }) => s.name === 'Route Supporter'),
  )

  res = await supporters.POST(post('http://localhost/api/supporters', { tierId: 'nope', name: 'X', email: 'a@b.co' }))
  check('POST /api/supporters rejects an unknown tier', res.status === 400)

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
