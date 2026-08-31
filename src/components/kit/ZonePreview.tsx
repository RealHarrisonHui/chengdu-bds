'use client'

import { useEffect, useRef, useState } from 'react'
import { ATLAS_SIZE, zonePixels } from '@/lib/kit/atlas'
import { composeKit } from '@/lib/kit/compose'
import { KIT_COLOURS } from '@/lib/kit/pattern'
import { ZONE_BY_ID, type KitVariant, type Zone } from '@/lib/zones'

/**
 * How an uploaded logo will actually print in a given sponsor zone.
 *
 * Rather than approximating the shirt, each swatch renders the real kit texture with
 * `composeKit` — the same function that feeds the 3D model — and crops the zone out of it.
 * So the preview is literally the pixels the shirt will show: the chevron pattern at its
 * true scale, the sleeve cuff, the keeper kit's vignette, and the logo fitted by the
 * compositor's own padding rather than by a CSS approximation of it.
 *
 * That last point is why this draws instead of using an `<img>`. An earlier version
 * overlaid the logo with `p-[10%]`, but the compositor pads by 10% of the zone's *shorter*
 * side while CSS percentage padding resolves against width — which rendered the artwork
 * ~16% small on the wide chest zone. Going through composeKit removes the whole class of
 * drift.
 *
 * Both kits are shown because one spot buys a placement on both, and the compositor draws
 * logos with no plate behind them, so a dark logo can read cleanly on the red outfield
 * shirt and vanish into the black keeper shirt.
 */

interface Props {
  zoneId: string
  logoUrl: string
  /**
   * Brand name printed under the artwork, or null when the logo stands alone.
   *
   * Passed straight through to `composeKit`, so the swatch shows the same lockup the shirt
   * would carry — including the fact that adding a name makes the logo smaller.
   */
  name?: string | null
}

/** Squad number drawn on the back panel. Matches useKitTexture's default. */
const PREVIEW_SQUAD_NUMBER = '9'

/** WCAG relative luminance. Needs linearised channels, hence the gamma step. */
function relativeLuminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG contrast ratio between two luminances, 1 (identical) to 21 (black on white). */
function contrastRatio(l1: number, l2: number): number {
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1]
  return (hi + 0.05) / (lo + 0.05)
}

function parseHex(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ]
}

/**
 * The worst contrast a logo gets against any shade of a kit's fabric.
 *
 * Deliberately the minimum across the three tones the zigzag paints — base plus the two
 * alternating chevron shades — rather than the contrast against their mean. A logo sits
 * *across* bands, so it goes muddy if it matches any single one of them; the bands it reads
 * well against don't rescue the ones it disappears into.
 *
 * Averaging instead was a real bug, caught by measuring rendered pixels: on the keeper kit
 * the near-black base (luminance 0.011) averaged with the lighter grey slashes comes to
 * ~0.051, which pushed a near-black logo to a 1.78 ratio and cleared the threshold — while
 * the crop plainly showed the logo vanishing into the base. Against the base alone it is
 * 1.07.
 *
 * The sleeve's trim cuff is not included: it occupies the bottom 6% of that panel and every
 * sleeve zone is inset well above it.
 */
function worstFabricContrast(variant: KitVariant, inkLum: number): number {
  const c = KIT_COLOURS[variant]
  return [c.base, c.pattern, c.patternAlt].reduce((worst, hex) => {
    const [r, g, b] = parseHex(hex)
    return Math.min(worst, contrastRatio(inkLum, relativeLuminance(r, g, b)))
  }, Infinity)
}

/**
 * Mean luminance of a logo's opaque pixels, or null if it can't be judged.
 *
 * Averages over ink only — pixels at least half opaque — because a logo is typically a
 * mark on transparency, and including the transparent field would drag every average
 * toward the same value and make the contrast test meaningless.
 *
 * Returns null when there's almost no ink to measure (under 0.5% of sampled pixels), so a
 * near-empty image produces no claim rather than a wrong one.
 */
function inkLuminance(img: HTMLImageElement): number | null {
  // Downsample: this is an average, and 64px of it is as good as 512px for far less work.
  const SAMPLE = 64
  const canvas = document.createElement('canvas')
  canvas.width = SAMPLE
  canvas.height = SAMPLE
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null

  ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE)
  let data: Uint8ClampedArray
  try {
    data = ctx.getImageData(0, 0, SAMPLE, SAMPLE).data
  } catch {
    // A cross-origin image would taint the canvas. Logos arrive either as `data:` URLs
    // from the upload route or as `blob:` URLs from the free try-on, both same-origin, so
    // this shouldn't happen — but a thrown SecurityError must not break the preview.
    return null
  }

  let total = 0
  let count = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue
    total += relativeLuminance(data[i], data[i + 1], data[i + 2])
    count++
  }

  const sampled = SAMPLE * SAMPLE
  if (count < sampled * 0.005) return null
  return total / count
}

/**
 * Below this ratio, ink and fabric are close enough that the print reads as a smudge.
 *
 * 1.5:1 is well under any WCAG text threshold, which is intentional: a logo is a shape,
 * not body copy, and flagging everything that fails AA would cry wolf on artwork that
 * prints perfectly well.
 */
const LOW_CONTRAST = 1.5

function KitSwatch({
  variant,
  zone,
  logo,
  name,
}: {
  variant: KitVariant
  zone: Zone
  /** Null until the logo decodes; the fabric still renders, so there's no layout jump. */
  logo: HTMLImageElement | null
  name: string | null
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const box = zonePixels(zone.panel, zone.rect)

    // Render the whole kit, then crop. Wasteful in the abstract — a 2048² draw to show a
    // few hundred pixels — but it happens once per upload, not per frame, and it is the
    // only way to be certain the preview and the shirt cannot disagree.
    const atlas = document.createElement('canvas')
    atlas.width = ATLAS_SIZE
    atlas.height = ATLAS_SIZE
    const actx = atlas.getContext('2d')
    if (!actx) return

    composeKit(actx, {
      variant,
      squadNumber: PREVIEW_SQUAD_NUMBER,
      zones: new Map([[zone.id, { zoneId: zone.id, image: logo, name }]]),
      // Hints and the focus outline are page furniture, not print. A dashed rectangle in
      // the preview would read as part of the artwork.
      showHints: false,
      focusZoneId: null,
      // The crest and manufacturer's mark sit on the chest above every sellable zone, so
      // no crop can contain them — not worth loading here.
      crest: null,
      manufacturer: null,
    })

    // Native atlas resolution, so CSS only ever scales down.
    canvas.width = Math.max(1, Math.round(box.w))
    canvas.height = Math.max(1, Math.round(box.h))
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.drawImage(
        atlas,
        box.x,
        box.y,
        box.w,
        box.h,
        0,
        0,
        canvas.width,
        canvas.height,
      )
    }

    // Release the scratch atlas rather than waiting for GC to notice 16MB.
    atlas.width = 0
    atlas.height = 0
  }, [variant, zone, logo, name])

  return (
    <figure className="m-0 min-w-0 flex-1">
      <canvas
        ref={canvasRef}
        // Intrinsic size is the zone's pixel rect, so the element's aspect is the print's
        // aspect with no CSS aspect-ratio needed.
        className="block w-full rounded-lg border border-black/20"
        role="img"
        aria-label={`Your logo previewed on the ${variant} kit`}
      />
      <figcaption className="mt-1 text-center text-[11px] capitalize text-muted">
        {variant} kit
      </figcaption>
    </figure>
  )
}

export function ZonePreview({ zoneId, logoUrl, name = null }: Props) {
  const zone = ZONE_BY_ID[zoneId]
  // Held together with the URL it describes, so a previous logo's verdict is never shown
  // against a newer one, and so nothing is set synchronously in the effect body.
  const [decoded, setDecoded] = useState<{
    url: string
    img: HTMLImageElement
    lowContrastOn: KitVariant[]
  } | null>(null)

  useEffect(() => {
    let live = true

    const img = new Image()
    img.onload = () => {
      if (!live) return
      const ink = inkLuminance(img)
      const lowContrastOn =
        ink === null
          ? []
          : (['outfield', 'keeper'] as KitVariant[]).filter(
              (v) => worstFabricContrast(v, ink) < LOW_CONTRAST,
            )
      setDecoded({ url: logoUrl, img, lowContrastOn })
    }
    // A logo that fails to decode is the upload's problem to report, not the preview's.
    img.src = logoUrl

    return () => {
      live = false
    }
  }, [logoUrl])

  if (!zone) return null

  const current = decoded?.url === logoUrl ? decoded : null
  const px = zonePixels(zone.panel, zone.rect)

  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-foreground">
          How it will print
        </span>
        <span className="text-xs text-muted">
          {zone.label} · {Math.round(px.w)}×{Math.round(px.h)} px of texture
        </span>
      </div>

      <div className="mt-1.5 flex gap-3">
        <KitSwatch
          variant="outfield"
          zone={zone}
          logo={current?.img ?? null}
          name={name}
        />
        <KitSwatch
          variant="keeper"
          zone={zone}
          logo={current?.img ?? null}
          name={name}
        />
      </div>

      {current && current.lowContrastOn.length > 0 && (
        <p className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-2 text-xs text-amber-300">
          Your logo is a similar shade to the{' '}
          {current.lowContrastOn.length === 2
            ? 'kits'
            : `${current.lowContrastOn[0]} kit`}
          , so it may not stand out once printed. Artwork with a lighter or darker outline
          reads better on both shirts.
        </p>
      )}

      <p className="mt-1.5 text-xs text-muted">
        Printed straight onto the fabric with no backing panel, so transparent areas show
        the shirt through.
      </p>
    </div>
  )
}
