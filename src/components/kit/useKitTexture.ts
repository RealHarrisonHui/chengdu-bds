'use client'

import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { ATLAS_SIZE } from '@/lib/kit/atlas'
import { CREST_URL, MANUFACTURER_LOGO_URL } from '@/lib/config'
import { composeKit, type ZoneRender } from '@/lib/kit/compose'
import type { KitVariant } from '@/lib/zones'
import type { SpotState } from '@/lib/types'

/**
 * Loaded images, cached at module scope.
 *
 * Not component state, for two reasons. An image that has already decoded should never be
 * refetched across remounts or kit-variant switches; and a per-mount "already requested"
 * set combined with a per-mount cancellation flag is actively broken under React
 * StrictMode, which mounts every effect twice in development: the first mount starts the
 * load and is then cancelled, the second mount skips it as already requested, and the
 * image resolves into a dead closure and is discarded. The crest never appeared on the
 * kit for exactly that reason.
 */
const imageCache = new Map<string, HTMLImageElement>()
const inFlight = new Map<string, Promise<HTMLImageElement>>()

/** Load a URL once, sharing the request between every caller that wants it. */
function loadImage(url: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(url)
  if (cached) return Promise.resolve(cached)

  let pending = inFlight.get(url)
  if (!pending) {
    pending = new Promise<HTMLImageElement>((resolve) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      const settle = () => {
        // Cached even on error: composeKit checks naturalWidth and falls back to the
        // sponsor's name, so one broken logo can't blank the kit.
        imageCache.set(url, img)
        inFlight.delete(url)
        resolve(img)
      }
      img.onload = settle
      img.onerror = settle
      img.src = url
    })
    inFlight.set(url, pending)
  }
  return pending
}

/** Images for the given URLs, re-rendering as each one lands. */
function useLogoImages(urls: string[]) {
  // Seeded from the cache so a remount draws with what's already decoded, rather than
  // flashing the fallback.
  const [images, setImages] = useState<Map<string, HTMLImageElement>>(
    () => new Map(imageCache),
  )
  const key = urls.join('|')

  useEffect(() => {
    let live = true
    for (const url of urls) {
      if (!url) continue
      loadImage(url).then(() => {
        // A fresh Map each time, so the signature below sees a new reference and redraws.
        if (live) setImages(new Map(imageCache))
      })
    }
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return images
}

export interface UseKitTextureArgs {
  variant: KitVariant
  spots: SpotState[]
  squadNumber?: string
  showHints?: boolean
  focusZoneId?: string | null
}

/**
 * Builds the CanvasTexture for a kit and redraws it when bids, logos or the focused
 * zone change — not per frame.
 */
export function useKitTexture({
  variant,
  spots,
  squadNumber = '9',
  showHints = true,
  focusZoneId = null,
}: UseKitTextureArgs) {
  // three.js resources are imperative and mutable by design: a CanvasTexture has to be
  // constructed once, then flagged with needsUpdate whenever its canvas is redrawn.
  // The React Compiler rules below assume immutable values, which doesn't apply here.
  /* eslint-disable react-hooks/immutability */
  const gfx = useMemo(() => {
    if (typeof document === 'undefined') return null
    const canvas = document.createElement('canvas')
    canvas.width = ATLAS_SIZE
    canvas.height = ATLAS_SIZE
    const texture = new THREE.CanvasTexture(canvas)
    // Mesh UVs here are authored bottom-up, matching GL, so no flip.
    texture.flipY = false
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    return { canvas, texture }
  }, [])

  const logoUrls = useMemo(
    () =>
      spots
        .map((s) => s.leader?.logoUrl)
        .filter((u): u is string => typeof u === 'string' && u.length > 0),
    [spots],
  )
  // The crest and the manufacturer's mark go through the same loader as sponsor artwork,
  // so the texture redraws once they land rather than needing their own effects.
  const allUrls = useMemo(
    () => [CREST_URL, MANUFACTURER_LOGO_URL, ...logoUrls],
    [logoUrls],
  )
  const images = useLogoImages(allUrls)
  const crest = images.get(CREST_URL) ?? null
  const manufacturer = images.get(MANUFACTURER_LOGO_URL) ?? null

  // A cheap signature of everything that affects the drawing.
  const signature = useMemo(
    () =>
      [
        variant,
        squadNumber,
        showHints ? 'h' : '-',
        focusZoneId ?? '-',
        ...spots.map(
          (s) =>
            `${s.zoneId}:${s.highBid ?? 0}:${s.leader?.name ?? ''}:${
              s.leader?.logoUrl ?? ''
            }`,
        ),
        // Changes as logos finish loading, so the kit redraws with them.
        allUrls.filter((u) => images.has(u)).length,
      ].join('|'),
    [variant, squadNumber, showHints, focusZoneId, spots, allUrls, images],
  )

  useEffect(() => {
    if (!gfx) return
    const ctx = gfx.canvas.getContext('2d')
    if (!ctx) return

    const zones = new Map<string, ZoneRender>()
    for (const spot of spots) {
      if (!spot.leader) continue
      const url = spot.leader.logoUrl
      const img = url ? images.get(url) ?? null : null
      const usable = img && img.naturalWidth > 0 ? img : null
      zones.set(spot.zoneId, {
        zoneId: spot.zoneId,
        image: usable,
        name: usable ? null : spot.leader.name,
      })
    }

    composeKit(ctx, {
      variant,
      squadNumber,
      zones,
      showHints,
      focusZoneId,
      crest: crest && crest.naturalWidth > 0 ? crest : null,
      manufacturer:
        manufacturer && manufacturer.naturalWidth > 0 ? manufacturer : null,
    })
    gfx.texture.needsUpdate = true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, gfx])

  useEffect(() => {
    if (!gfx) return
    const { texture } = gfx
    return () => texture.dispose()
  }, [gfx])
  /* eslint-enable react-hooks/immutability */

  return gfx?.texture ?? null
}
