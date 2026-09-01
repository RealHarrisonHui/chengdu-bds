'use client'

import { useState } from 'react'
import Link from 'next/link'
import { formatGBP } from '@/lib/config'
import { uploadLogo } from '@/lib/uploadLogo'
import { SUPPORTER_TIERS } from '@/lib/zones'
import { CheckoutFields } from './CheckoutFields'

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
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [paymentIntentId, setPaymentIntentId] = useState<string | null>(null)
  const [clientSecret, setClientSecret] = useState<string | null>(null)
  const [publishableKey, setPublishableKey] = useState<string | null>(null)

  const tier = SUPPORTER_TIERS.find((t) => t.id === tierId)!

  async function upload(file: File) {
    setError(null)
    try {
      setLogoUrl(await uploadLogo(file))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.')
    }
  }

  async function finish(intentId: string) {
    const res = await fetch('/api/supporters', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paymentIntentId: intentId }),
    })
    const json = await res.json()
    if (!res.ok || !json.ok) throw new Error(json.message ?? 'Something went wrong.')
    setDone(true)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (paymentIntentId && clientSecret) return
    if (tier.kind === 'logo' && !logoUrl) {
      setError('Upload a logo for this tier.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const intentRes = await fetch('/api/payments/intent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'supporter',
          tierId,
          name,
          email,
          logoUrl,
          acceptedTerms: true,
        }),
      })
      const intent = await intentRes.json()
      if (!intentRes.ok || !intent.ok) {
        throw new Error(intent.message ?? 'Could not start payment.')
      }
      setPaymentIntentId(intent.paymentIntentId)
      if (intent.mock) {
        await finish(intent.paymentIntentId)
        return
      }
      setClientSecret(intent.clientSecret)
      setPublishableKey(intent.publishableKey)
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

      <label className="mt-4 flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={acceptedTerms}
          onChange={(e) => setAcceptedTerms(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-foreground"
          required
        />
        <span className="text-xs leading-relaxed text-muted">
          I accept the{' '}
          <Link href="/terms" className="font-medium text-foreground underline">
            terms
          </Link>{' '}
          and{' '}
          <Link href="/privacy" className="font-medium text-foreground underline">
            privacy policy
          </Link>
          .
        </span>
      </label>

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-300">
          {error}
        </p>
      )}

      {clientSecret && publishableKey && paymentIntentId ? (
        <div className="mt-5">
          <CheckoutFields
            clientSecret={clientSecret}
            publishableKey={publishableKey}
            busyLabel="Processing…"
            payLabel={`Pay ${formatGBP(tier.priceGBP * 100)}`}
            onError={setError}
            onPaid={() => finish(paymentIntentId)}
          />
        </div>
      ) : (
        <button
          type="submit"
          disabled={busy || !acceptedTerms || (tier.kind === 'logo' && !logoUrl)}
          className="mt-5 w-full rounded-xl bg-foreground px-4 py-3 font-semibold text-white transition hover:bg-stone-700 disabled:opacity-50"
        >
          {busy
            ? 'Starting payment…'
            : `Continue to pay ${formatGBP(tier.priceGBP * 100)}`}
        </button>
      )}
    </form>
  )
}
