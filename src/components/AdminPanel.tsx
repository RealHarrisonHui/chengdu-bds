'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { formatGBP } from '@/lib/config'

interface AdminSponsor {
  id: string
  name: string
  email?: string
  url: string | null
  logoUrl: string | null
  hidden: boolean
  spotId: string | null
  spotLabel: string | null
  amount: number
  /** True while this sponsor holds the spot. Both stores return this; `status` never existed. */
  leading: boolean
  createdAt: string
}

interface AdminSupporter {
  id: string
  name: string
  email: string
  tierId: string
  amount: number
  hidden: boolean
}

interface AdminData {
  sponsors: AdminSponsor[]
  supporters: AdminSupporter[]
  settings: { goal: number; closesAt: string; auctionClosed: boolean }
  state: { totals: { raised: number; goal: number; percent: number } }
  payments: Array<{
    id: string
    kind: string
    amount: number
    holdId: string | null
    createdAt?: string
  }>
  mockPayments: boolean
  emailEnabled: boolean
  /** Which store is live. 'memory' means every bid is lost on restart or redeploy. */
  storeBackend: 'supabase' | 'memory'
}

/**
 * @param configured Whether ADMIN_PASSWORD is set on the server.
 *
 * Passed in because the panel is a client component and cannot read the variable itself.
 * Without it the sign-in screen told everyone to "set ADMIN_PASSWORD to enable this page"
 * even when it was already set — an instruction that read as a failure to the one person
 * who had configured it correctly.
 */
function toLocalInput(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function AdminPanel({ configured = true }: { configured?: boolean }) {
  const [authed, setAuthed] = useState(false)
  const [password, setPassword] = useState('')
  const [data, setData] = useState<AdminData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch('/api/admin', { cache: 'no-store' })
    if (res.status === 401) {
      setAuthed(false)
      return
    }
    const json = await res.json()
    if (json.ok) {
      setData(json)
      setAuthed(true)
    }
  }, [])

  // Check for an existing admin cookie once on mount. This is a genuine external-system
  // read rather than derived state, so an effect is the right place for it; the ref
  // guard keeps React 19's double-invoked development mount from firing two requests.
  const bootstrapped = useRef(false)
  useEffect(() => {
    if (bootstrapped.current) return
    bootstrapped.current = true
    void load()
  }, [load])

  async function act(body: Record<string, unknown>) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.message ?? 'Failed.')
      await load()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed.')
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!authed) {
    return (
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (await act({ action: 'login', password })) setPassword('')
        }}
        className="mx-auto mt-20 max-w-sm rounded-2xl border border-line bg-surface p-6"
      >
        <h1 className="text-lg font-medium text-foreground">Admin</h1>
        <p className="mt-1 text-sm text-muted">
          {configured
            ? 'Enter the organiser password.'
            : 'Set ADMIN_PASSWORD in the environment to enable this page.'}
        </p>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoComplete="current-password"
          className="mt-4 w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-foreground placeholder-stone-400 focus:border-foreground/40 focus:outline-none"
        />
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-300">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="mt-4 w-full rounded-xl bg-foreground px-4 py-2.5 font-semibold text-white transition hover:bg-stone-700 disabled:opacity-50"
        >
          Sign in
        </button>
      </form>
    )
  }

  if (!data) return <p className="p-8 text-muted">Loading…</p>

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-foreground">Admin</h1>
        <div className="flex gap-2">
          <a
            href="/api/admin?export=csv"
            className="rounded-lg border border-line px-3 py-1.5 text-sm text-foreground hover:bg-stone-200"
          >
            Export CSV
          </a>
          <button
            type="button"
            onClick={() => act({ action: 'logout' }).then(() => setAuthed(false))}
            className="rounded-lg border border-line px-3 py-1.5 text-sm text-foreground hover:bg-stone-200"
          >
            Sign out
          </button>
        </div>
      </div>

      {data.mockPayments && (
        <p className="mt-4 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-800">
          Payments are mocked — no real money moves. Set Stripe keys (and{' '}
          <code className="rounded bg-black/10 px-1 py-0.5 text-xs">PAYMENTS=stripe</code>{' '}
          locally) before going live. Sponsorship income must route through the club
          account.
        </p>
      )}

      {!data.emailEnabled && (
        <p className="mt-4 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-800">
          Email is off — outbid and winner messages will not send. Set{' '}
          <code className="rounded bg-black/10 px-1 py-0.5 text-xs">RESEND_API_KEY</code>.
        </p>
      )}

      {data.storeBackend === 'memory' && (
        <p className="mt-4 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-200">
          <strong>Memory store active:</strong> every bid and supporter is lost when the
          server restarts or redeploys. Set <code className="bg-black/20 px-1 py-0.5 rounded text-xs">NEXT_PUBLIC_SUPABASE_URL</code> and <code className="bg-black/20 px-1 py-0.5 rounded text-xs">SUPABASE_SERVICE_ROLE_KEY</code> for
          persistent storage.
        </p>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-500/10 p-3 text-sm text-red-300">
          {error}
        </p>
      )}

      <section className="mt-6 rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-medium text-foreground">Campaign</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="text-sm text-muted">
            Closes at
            <input
              type="datetime-local"
              defaultValue={toLocalInput(data.settings.closesAt)}
              onBlur={(e) =>
                e.target.value &&
                act({
                  action: 'settings',
                  closesAt: new Date(e.target.value).toISOString(),
                })
              }
              className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-foreground"
            />
            <span className="mt-1 block text-[11px]">
              Times are in your local timezone. Saved as{' '}
              {new Date(data.settings.closesAt).toISOString()}.
            </span>
          </label>
          <label className="text-sm text-muted">
            Goal (£)
            <input
              type="number"
              min={1}
              defaultValue={data.settings.goal / 100}
              onBlur={(e) =>
                act({ action: 'settings', goalGBP: Number(e.target.value) })
              }
              className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-foreground"
            />
          </label>
          <div className="text-sm text-muted">
            Raised
            <div className="mt-1 py-1.5 text-lg font-semibold text-foreground">
              {formatGBP(data.state.totals.raised)}{' '}
              <span className="text-sm font-normal text-muted">
                ({data.state.totals.percent}%)
              </span>
            </div>
          </div>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            checked={data.settings.auctionClosed}
            onChange={(e) =>
              act({ action: 'settings', auctionClosed: e.target.checked })
            }
          />
          Auction closed (stops all bidding)
        </label>
      </section>

      {/* The control that makes instant display safe. */}
      <section className="mt-6">
        <h2 className="mb-1 font-medium text-foreground">
          Logos on the kit ({data.sponsors.length})
        </h2>
        <p className="mb-3 text-sm text-muted">
          Logos go live the moment they&apos;re uploaded. Hide removes one from the kit
          and the public page immediately.
        </p>
        <div className="grid gap-2">
          {data.sponsors.length === 0 && (
            <p className="rounded-xl border border-line p-4 text-sm text-muted">
              No bids yet.
            </p>
          )}
          {data.sponsors.map((s) => (
            <div
              key={s.id}
              className={`flex items-center gap-3 rounded-xl border p-3 ${
                s.hidden
                  ? 'border-red-900/60 bg-red-950/20'
                  : 'border-line bg-surface'
              }`}
            >
              {s.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={s.logoUrl}
                  alt=""
                  className="h-10 w-10 shrink-0 rounded bg-white object-contain p-0.5"
                />
              ) : (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-stone-200 text-xs text-muted">
                  —
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-foreground">{s.name}</div>
                <div className="truncate text-xs text-muted">
                  {s.spotLabel ?? 'no spot'} · {formatGBP(s.amount)}
                  {s.email ? ` · ${s.email}` : ''}
                  {s.url ? ` · ${s.url}` : ''}
                  {s.hidden ? ' · hidden' : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  act({ action: 'hideSponsor', id: s.id, hidden: !s.hidden })
                }
                disabled={busy}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${
                  s.hidden
                    ? 'bg-stone-200 text-foreground hover:bg-stone-300'
                    : 'bg-red-500/15 text-red-300 hover:bg-red-500/25'
                }`}
              >
                {s.hidden ? 'Restore' : 'Hide'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-6">
        <h2 className="mb-1 font-medium text-foreground">
          Supporters ({data.supporters?.length ?? 0})
        </h2>
        <p className="mb-3 text-sm text-muted">
          Fixed-price contributions. Hide removes a name from the public wall.
        </p>
        <div className="grid gap-2">
          {(data.supporters ?? []).length === 0 && (
            <p className="rounded-xl border border-line p-4 text-sm text-muted">
              No supporters yet.
            </p>
          )}
          {(data.supporters ?? []).map((s) => (
            <div
              key={s.id}
              className={`flex items-center gap-3 rounded-xl border p-3 ${
                s.hidden ? 'border-red-900/60 bg-red-950/20' : 'border-line bg-surface'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-foreground">{s.name}</div>
                <div className="truncate text-xs text-muted">
                  {s.tierId} · {formatGBP(s.amount)}
                  {s.email ? ` · ${s.email}` : ''}
                  {s.hidden ? ' · hidden' : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  act({ action: 'hideSupporter', id: s.id, hidden: !s.hidden })
                }
                disabled={busy}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${
                  s.hidden
                    ? 'bg-stone-200 text-foreground hover:bg-stone-300'
                    : 'bg-red-500/15 text-red-700 hover:bg-red-500/25'
                }`}
              >
                {s.hidden ? 'Restore' : 'Hide'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-6">
        <h2 className="mb-3 font-medium text-foreground">Payment log</h2>
        <div className="overflow-hidden rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Event</th>
                <th className="px-3 py-2 font-medium">Reference</th>
                <th className="px-3 py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.payments.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-3 py-3 text-muted">
                    Nothing yet.
                  </td>
                </tr>
              )}
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 capitalize text-foreground">{p.kind}</td>
                  <td className="px-3 py-2 font-mono text-xs text-muted">
                    {p.holdId ? `${p.holdId.slice(0, 20)}…` : '—'}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground">
                    {formatGBP(p.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {process.env.NODE_ENV !== 'production' && (
        <section className="mt-6 rounded-2xl border border-line p-4">
          <h2 className="font-medium text-foreground">Demo data</h2>
          <p className="mt-1 text-sm text-muted">
            Replaces everything with plausible bids, for showing the team.
          </p>
          <button
            type="button"
            onClick={() => act({ action: 'seed' })}
            disabled={busy}
            className="mt-3 rounded-lg border border-line px-3 py-1.5 text-sm text-foreground hover:bg-stone-200 disabled:opacity-50"
          >
            Reseed
          </button>
        </section>
      )}
    </main>
  )
}