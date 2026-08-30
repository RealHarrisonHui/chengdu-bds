'use client'

import { useState } from 'react'
import Link from 'next/link'
import { formatGBP } from '@/lib/config'
import { SUPPORTER_TIERS } from '@/lib/zones'

export function SupportForm({ initialTier }: { initialTier?: string }) {
  const [tierId, setTierId] = useState(
    SUPPORTER_TIERS.some((t) => t.id === initialTier)
      ? initialTier!
      : SUPPORTER_TIERS[0].id,
  )
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [logoUrl, setLogoUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const tier = SUPPORTER_TIERS.find((t) => t.id === tierId)!

  async function upload(file: File) {
    setError(null)
    const form = new FormData()
    form.append('file', file)
    const res = await fetch('/api/upload', { method: 'POST', body: form })
    const json = await res.json()
    if (!res.ok || !json.ok) {
      setError(json.message ?? 'Upload failed.')
      return
    }
    setLogoUrl(json.url)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/supporters', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tierId, name, email, logoUrl }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.message ?? 'Something went wrong.')
      setDone(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-2xl">
          ✓
        </div>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Thank you</h2>
        <p className="mt-2 text-sm text-muted">
          You&apos;re on the supporter wall. We&apos;ll email {email} before the kit
          goes to print.
        </p>
        <Link
          href="/"
          className="mt-5 inline-block rounded-xl bg-foreground px-5 py-2.5 font-semibold text-white transition hover:bg-stone-700"
        >
          Back to the auction
        </Link>
      </div>
    )
  }

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border border-line bg-surface p-6"
    >
      <fieldset>
        <legend className="text-sm font-medium text-foreground">Pick a tier</legend>
        <div className="mt-2 grid gap-2">
          {SUPPORTER_TIERS.map((t) => (
            <label
              key={t.id}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                tierId === t.id
                  ? 'border-amber-400/60 bg-amber-400/5'
                  : 'border-line hover:border-line'
              }`}
            >
              <input
                type="radio"
                name="tier"
                value={t.id}
                checked={tierId === t.id}
                onChange={() => setTierId(t.id)}
                className="mt-1"
              />
              <span className="flex-1">
                <span className="flex items-baseline justify-between">
                  <span className="font-medium text-foreground">{t.label}</span>
                  <span className="font-semibold text-amber-300">
                    {formatGBP(t.priceGBP * 100)}
                  </span>
                </span>
                <span className="mt-1 block text-xs text-muted">{t.blurb}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="mt-4 block text-sm font-medium text-foreground">
        Name to display
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={80}
          placeholder="Your name, or your business"
          className="mt-1.5 w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-foreground placeholder-stone-400 focus:border-foreground/40 focus:outline-none"
        />
      </label>

      <label className="mt-3 block text-sm font-medium text-foreground">
        Email
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          placeholder="you@example.com"
          className="mt-1.5 w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-foreground placeholder-stone-400 focus:border-foreground/40 focus:outline-none"
        />
        <span className="mt-1 block text-xs text-muted">
          Only used to confirm before the kit goes to print.
        </span>
      </label>

      {tier.kind === 'logo' && (
        <label className="mt-3 block text-sm font-medium text-foreground">
          Your logo
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) upload(f)
            }}
            className="mt-1.5 w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-stone-200 file:px-3 file:py-1.5 file:text-sm file:text-foreground"
          />
          {logoUrl && (
            <span className="mt-2 flex items-center gap-2 text-xs text-emerald-400">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={logoUrl}
                alt="Your logo"
                className="h-8 w-8 rounded bg-white object-contain p-0.5"
              />
              Uploaded
            </span>
          )}
        </label>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-300">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="mt-5 w-full rounded-xl bg-foreground px-4 py-3 font-semibold text-white transition hover:bg-stone-700 disabled:opacity-50"
      >
        {busy ? 'Processing…' : `Support with ${formatGBP(tier.priceGBP * 100)}`}
      </button>
    </form>
  )
}
