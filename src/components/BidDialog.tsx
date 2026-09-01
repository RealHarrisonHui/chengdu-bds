'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CAMPAIGN, depositForPence, formatGBP } from '@/lib/config'
import { uploadLogo } from '@/lib/uploadLogo'
import { ZonePreview } from './kit/ZonePreview'
import { CheckoutFields } from './CheckoutFields'
import type { AuctionState, SpotState } from '@/lib/types'

interface Props {
  spot: SpotState
  onClose: () => void
  onBid: (state: AuctionState) => void
  /**
   * Logo already chosen in the free try-on, carried in so nobody picks the same file twice.
   *
   * `url` is a `blob:` URL that resolves only in this tab, so it is good for the preview
   * and useless as a bid's stored logo — see `submit`, which uploads `file` at the one
   * moment a durable URL is actually needed.
   */
  initialLogo?: {
    url: string
    file: File
    /** The try-on's "logo already includes my name" choice, so it isn't asked twice. */
    nameInLogo?: boolean
  }
}

export function BidDialog({ spot, onClose, onBid, initialLogo }: Props) {
  const [amount, setAmount] = useState(() => String(spot.minNextBid / 100))
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [url, setUrl] = useState('')
  // What the preview draws. Either a `blob:` URL from the try-on or a `data:` URL the
  // upload route returned.
  const [logoUrl, setLogoUrl] = useState<string | null>(initialLogo?.url ?? null)
  /**
   * A logo that exists only on this device and still has to be uploaded.
   *
   * Non-null exactly when the artwork came from the try-on, which deliberately never made
   * a request. Cleared as soon as the bytes have a server-side URL.
   */
  const [pendingFile, setPendingFile] = useState<File | null>(
    initialLogo?.file ?? null,
  )
  /**
   * "My logo already includes my brand name."
   *
   * Note this only decides what is *printed on the shirt*. Unlike the try-on, the display
   * name below stays required either way: it is what the auction list, the sponsor CSV and
   * the outbid emails call this bidder, and none of that can read a wordmark out of a PNG.
   */
  const [nameInLogo, setNameInLogo] = useState(initialLogo?.nameInLogo ?? false)
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [paymentIntentId, setPaymentIntentId] = useState<string | null>(null)
  const [clientSecret, setClientSecret] = useState<string | null>(null)
  const [publishableKey, setPublishableKey] = useState<string | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const paySectionRef = useRef<HTMLDivElement>(null)
  const firstFieldRef = useRef<HTMLInputElement>(null)

  const scrollPayIntoView = useCallback(() => {
    const dialog = dialogRef.current
    if (!dialog) {
      paySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    dialog.scrollTo({ top: dialog.scrollHeight, behavior: 'smooth' })
  }, [])

  useEffect(() => {
    firstFieldRef.current?.focus()
  }, [])
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (!clientSecret) return
    scrollPayIntoView()
  }, [clientSecret, scrollPayIntoView])

  const pence = Math.round(Number(amount) * 100)
  const validAmount = Number.isFinite(pence) && pence >= spot.minNextBid
  const deposit = validAmount ? depositForPence(pence) : 0

  async function upload(file: File) {
    setUploading(true)
    setError(null)
    try {
      setLogoUrl(await uploadLogo(file))
      // Uploaded, so there is nothing left for submit to send.
      setPendingFile(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed.')
    } finally {
      setUploading(false)
    }
  }

  async function storedArtwork(): Promise<string> {
    if (pendingFile) {
      setUploading(true)
      try {
        const stored = await uploadLogo(pendingFile)
        setLogoUrl(stored)
        setPendingFile(null)
        return stored
      } finally {
        setUploading(false)
      }
    }
    if (!logoUrl) throw new Error('Upload a logo to bid.')
    return logoUrl
  }

  async function finishBid(intentId: string) {
    const res = await fetch('/api/bids', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paymentIntentId: intentId }),
    })
    const json = await res.json()
    if (!res.ok || !json.ok) {
      if (json.minNextBid) setAmount(String(json.minNextBid / 100))
      throw new Error(json.message ?? 'Could not place bid.')
    }
    onBid(json.state)
    setDone(true)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (paymentIntentId && clientSecret) return
    setBusy(true)
    setError(null)
    try {
      const storedLogoUrl = await storedArtwork()
      const intentRes = await fetch('/api/payments/intent', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'bid',
          spotId: spot.zoneId,
          amountGBP: Number(amount),
          name,
          email,
          sponsorUrl: url || null,
          logoUrl: storedLogoUrl,
          printName: !nameInLogo,
          acceptedTerms: true,
        }),
      })
      const intent = await intentRes.json()
      if (!intentRes.ok || !intent.ok) {
        throw new Error(intent.message ?? 'Could not start payment.')
      }
      setPaymentIntentId(intent.paymentIntentId)
      if (intent.mock) {
        await finishBid(intent.paymentIntentId)
        return
      }
      setClientSecret(intent.clientSecret)
      setPublishableKey(intent.publishableKey)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not place bid.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bid-title"
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-line bg-surface p-6 sm:rounded-2xl"
      >
        {done ? (
          <div className="text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-2xl">
              ✓
            </div>
            <h2 className="mt-4 text-xl font-semibold text-foreground">
              You&apos;re the top bid on {spot.label}
            </h2>
            <p className="mt-2 text-sm text-muted">
              Your logo is on the kit now — rotate the model to see it. If someone
              outbids you we&apos;ll email {email} and refund your deposit
              automatically.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 w-full rounded-xl bg-foreground px-4 py-2.5 font-semibold text-white transition hover:bg-stone-700"
            >
              Back to the kit
            </button>
          </div>
        ) : (
          <form onSubmit={submit}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="bid-title" className="text-xl font-semibold text-foreground">
                  Bid on {spot.label}
                </h2>
                <p className="mt-1 text-sm text-muted">
                  {spot.sizeLabel} · appears on both the outfield and keeper kit
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="rounded-lg p-1 text-muted hover:bg-stone-200 hover:text-foreground"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 rounded-xl bg-surface p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted">
                  {spot.highBid ? 'Current top bid' : 'Opening price'}
                </span>
                <span className="font-medium text-foreground">
                  {formatGBP(spot.highBid ?? spot.floor)}
                </span>
              </div>
              <div className="mt-1 flex justify-between">
                <span className="text-muted">Minimum to lead</span>
                <span className="font-medium text-foreground">
                  {formatGBP(spot.minNextBid)}
                </span>
              </div>
            </div>

            <label className="mt-4 block text-sm font-medium text-foreground">
              Your bid
              <div className="mt-1.5 flex items-center rounded-xl border border-line bg-surface focus-within:border-foreground/40">
                <span className="pl-3 text-muted">£</span>
                <input
                  ref={firstFieldRef}
                  type="number"
                  min={spot.minNextBid / 100}
                  step="1"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                  className="w-full bg-transparent px-2 py-2.5 text-foreground outline-none"
                />
              </div>
            </label>
            {!validAmount && amount !== '' && (
              <p className="mt-1 text-xs text-amber-400">
                Needs to be at least {formatGBP(spot.minNextBid)}.
              </p>
            )}

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium text-foreground">
                Name to display
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={80}
                  // Required regardless of the print choice: this names the bidder in the
                  // auction list and the CSV, not just on the shirt.
                  placeholder="Your brand or name"
                  className="mt-1.5 w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-foreground outline-none focus:border-foreground/40"
                />
              </label>
              <label className="block text-sm font-medium text-foreground">
                Email
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  className="mt-1.5 w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-foreground outline-none focus:border-foreground/40"
                />
              </label>
            </div>

            <label className="mt-3 block text-sm font-medium text-foreground">
              Website <span className="text-muted">(optional)</span>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://"
                className="mt-1.5 w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-foreground outline-none focus:border-foreground/40"
              />
            </label>

            <div className="mt-3">
              <span className="text-sm font-medium text-foreground">Your logo</span>
              <div className="mt-1.5 flex items-center gap-3">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) upload(f)
                  }}
                  className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-stone-200 file:px-3 file:py-2 file:text-sm file:text-foreground hover:file:bg-stone-300"
                />
                {logoUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setLogoUrl(null)
                      setPendingFile(null)
                    }}
                    className="shrink-0 rounded-lg border border-line px-2.5 py-1.5 text-xs text-muted hover:bg-stone-200 hover:text-foreground"
                  >
                    Remove
                  </button>
                )}
              </div>
              <p className="mt-1 text-xs text-muted">
                {uploading
                  ? 'Uploading…'
                  : logoUrl
                    ? 'Pick another file to replace it.'
                    : 'PNG, JPG or WebP, under 2 MB. Required — this is what gets printed.'}
              </p>

              {/* Only meaningful once there is artwork to sit above the name. */}
              {logoUrl && (
                <label className="mt-3 flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={nameInLogo}
                    onChange={(e) => setNameInLogo(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-foreground"
                  />
                  <span className="text-xs leading-relaxed text-muted">
                    <span className="font-medium text-foreground">
                      My logo already includes my brand name
                    </span>
                    <br />
                    Tick this and your artwork is used on its own, full size.
                  </span>
                </label>
              )}

              {logoUrl && (
                <ZonePreview
                  zoneId={spot.zoneId}
                  logoUrl={logoUrl}
                  name={nameInLogo ? null : name.trim() || null}
                />
              )}
            </div>

            <div className="mt-4 rounded-xl border border-line bg-surface p-3 text-xs text-muted">
              A {Math.round(CAMPAIGN.depositRate * 100)}% deposit
              {validAmount ? ` (${formatGBP(deposit)})` : ''} is charged when you bid,
              minimum {formatGBP(CAMPAIGN.depositMinGBP * 100)}. If you are outbid it is
              refunded automatically (typically 5–10 working days). If you win, it
              counts towards the total and we invoice the rest.
            </div>

            <label className="mt-3 flex cursor-pointer items-start gap-2.5">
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
              <p
                role="alert"
                className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300"
              >
                {error}
              </p>
            )}

            {clientSecret && publishableKey && paymentIntentId ? (
              <div ref={paySectionRef} className="mt-4 scroll-mt-4">
                <p className="mb-3 text-sm font-medium text-foreground">
                  Pay the {formatGBP(deposit)} deposit to place this bid.
                </p>
                <CheckoutFields
                  clientSecret={clientSecret}
                  publishableKey={publishableKey}
                  busyLabel="Placing bid…"
                  payLabel={`Pay ${formatGBP(deposit)} deposit`}
                  onError={setError}
                  onPaid={() => finishBid(paymentIntentId)}
                  onReady={() => {
                    scrollPayIntoView()
                    window.setTimeout(scrollPayIntoView, 250)
                  }}
                />
              </div>
            ) : (
              <button
                type="submit"
                disabled={
                  busy ||
                  uploading ||
                  !validAmount ||
                  !logoUrl ||
                  !acceptedTerms
                }
                className="mt-4 w-full rounded-xl bg-foreground px-4 py-3 font-semibold text-white transition hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? 'Starting payment…' : `Continue to pay ${validAmount ? formatGBP(deposit) : ''}`}
              </button>
            )}
            <p className="mt-2 text-center text-xs text-muted">
              The club has final say over what goes on the kit.
            </p>
          </form>
        )}
      </div>
    </div>
  )
}
