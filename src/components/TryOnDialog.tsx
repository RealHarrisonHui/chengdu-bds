'use client'

import { useEffect, useRef, useState } from 'react'
import { localLogoPreview } from '@/lib/uploadLogo'
import { ZonePreview } from './kit/ZonePreview'
import type { SpotState } from '@/lib/types'

/**
 * Try-on modal: put your artwork on this spot, free.
 *
 * Deliberately the shortest form on the site. `BidDialog` needs an amount, a display name,
 * an email and a deposit acknowledgement, because it creates a financial commitment. This
 * creates nothing — no row, no request, no stored file — so asking for any of that would be
 * collecting data to no purpose. It asks for artwork, and then one question about it.
 *
 * That question is the brand name. A sponsor's logo is often a wordmark that already spells
 * the company out, and printing the name again underneath would be redundant *and* smaller:
 * the name takes a band off the bottom of the zone, so the artwork has to shrink to fit
 * above it. Rather than leave people to discover that by eye, the checkbox states the
 * trade-off and defaults to whichever is more likely to look right.
 */

export interface TryOnDraft {
  zoneId: string
  /** Blob URL of the chosen artwork. This document only. */
  url: string
  /** The shrunk file behind `url`, kept so a later bid uploads these exact bytes. */
  file: File
  /**
   * Brand name printed under the logo, or null when the artwork stands alone.
   *
   * Null is a choice, not missing data — see the checkbox below.
   */
  name: string | null
}

interface Props {
  spot: SpotState
  /** Existing try-on for this spot, so reopening it doesn't start from scratch. */
  initial?: TryOnDraft | null
  onClose: () => void
  onApply: (draft: TryOnDraft) => void
  onClear: () => void
  /** Switch to the real bid form for this spot, carrying the artwork over. */
  onBid: () => void
}

export function TryOnDialog({
  spot,
  initial,
  onClose,
  onApply,
  onClear,
  onBid,
}: Props) {
  /** The chosen artwork. Null until something is picked — everything else waits on it. */
  const [logo, setLogo] = useState<{ url: string; file: File } | null>(
    initial ? { url: initial.url, file: initial.file } : null,
  )
  const [name, setName] = useState(initial?.name ?? '')
  /**
   * "My logo already includes my brand name."
   *
   * On a reopen this is derived from the draft rather than reset: a draft with no name is
   * one where this was ticked, so the dialog comes back in the state it was left in.
   */
  const [nameInLogo, setNameInLogo] = useState(
    initial ? initial.name === null : false,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  /** What the shirt should print: the trimmed name, unless it's already in the artwork. */
  function printedName(text: string, inLogo: boolean): string | null {
    if (inLogo) return null
    const trimmed = text.trim()
    return trimmed ? trimmed : null
  }

  /**
   * Push the current choice to the kit.
   *
   * Applied on every change rather than behind a confirm button: the entire point is to see
   * it on the shirt, and a preview you have to re-submit after each tweak is a worse preview.
   */
  function apply(next: {
    logo?: { url: string; file: File } | null
    text?: string
    inLogo?: boolean
  }) {
    const l = next.logo !== undefined ? next.logo : logo
    if (!l) return
    onApply({
      zoneId: spot.zoneId,
      url: l.url,
      file: l.file,
      name: printedName(
        next.text !== undefined ? next.text : name,
        next.inLogo !== undefined ? next.inLogo : nameInLogo,
      ),
    })
  }

  async function pick(chosen: File) {
    setBusy(true)
    setError(null)
    try {
      const local = await localLogoPreview(chosen)
      const next = { url: local.url, file: local.file }
      setLogo(next)
      apply({ logo: next })
      // Send them to the name field, which is the only remaining decision.
      requestAnimationFrame(() => nameRef.current?.focus())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That image could not be read.')
    } finally {
      setBusy(false)
      // Reset so re-picking the same file still fires a change event.
      if (inputRef.current) inputRef.current.value = ''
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
        role="dialog"
        aria-modal="true"
        aria-labelledby="tryon-title"
        className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-line bg-surface p-6 sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="tryon-title" className="text-xl font-semibold text-foreground">
              Try {spot.label}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {spot.sizeLabel} · free preview, nothing is saved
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

        <div className="mt-4">
          <label className="block text-sm font-medium text-foreground">
            Your logo
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) pick(f)
              }}
              className="mt-1.5 block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-stone-200 file:px-3 file:py-2 file:text-sm file:text-foreground hover:file:bg-stone-300"
            />
          </label>
          <p className="mt-1 text-xs text-muted">
            {busy
              ? 'Reading…'
              : logo
                ? 'Pick another file to replace it.'
                : 'PNG, JPG or WebP, under 2 MB. Stays on your device.'}
          </p>
        </div>

        {/* Everything past this point is about artwork that exists, so it stays out of the
            way until there is some. A disabled name field next to an empty file input would
            just be two dead controls. */}
        {logo && (
          <>
            <div className="mt-4 border-t border-line pt-4">
              <label className="block text-sm font-medium text-foreground">
                Brand name under the logo
                <input
                  ref={nameRef}
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    apply({ text: e.target.value })
                  }}
                  disabled={nameInLogo}
                  maxLength={40}
                  placeholder="Your brand or name"
                  className="mt-1.5 w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-foreground outline-none focus:border-foreground/40 disabled:cursor-not-allowed disabled:opacity-40"
                />
              </label>

              <label className="mt-2.5 flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={nameInLogo}
                  onChange={(e) => {
                    setNameInLogo(e.target.checked)
                    apply({ inLogo: e.target.checked })
                  }}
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
            </div>

            <ZonePreview
              zoneId={spot.zoneId}
              logoUrl={logo.url}
              name={printedName(name, nameInLogo)}
            />
          </>
        )}

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300"
          >
            {error}
          </p>
        )}

        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={!logo}
            className="flex-1 rounded-xl bg-foreground px-4 py-2.5 font-semibold text-white transition hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {logo ? 'See it on the kit' : 'Upload a logo to continue'}
          </button>
          {logo && (
            <button
              type="button"
              onClick={onClear}
              className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium text-muted transition hover:bg-stone-200 hover:text-foreground"
            >
              Remove
            </button>
          )}
        </div>

        {/* The one commercial nudge here, and it stays a link rather than a competing
            primary button: someone in try-on mode is exploring, not buying. */}
        {logo && !spot.closed && spot.sellable && (
          <button
            type="button"
            onClick={onBid}
            className="mt-3 w-full text-center text-xs font-medium text-muted underline decoration-line underline-offset-2 hover:text-foreground"
          >
            Like it? Bid on {spot.label} to make it real
          </button>
        )}
      </div>
    </div>
  )
}
