'use client'

/**
 * Hover label for the spot under the cursor.
 *
 * The kit texture already draws a dashed outline and a price into every empty zone, so the
 * shirt shows what's for sale on its own. This adds the one thing pixels on a mesh can't:
 * crisp text naming the spot, its live price and what it takes to lead — but only for the
 * zone being pointed at, so twelve labels never sit on the shirt at once.
 *
 * Deliberately not interactive. A label that captured the pointer would steal it from the
 * mesh underneath, firing `onPointerOut` and hiding the very label the cursor just entered
 * — a flicker loop. With `pointer-events: none` the hover stays on the mesh, and the click
 * target for bidding is the whole zone on the shirt rather than a 20px button.
 *
 * It renders inside the r3f tree (it needs the camera to project a 3D anchor to the screen)
 * but as plain HTML via drei's `Html`, so the text stays sharp at any zoom.
 */

import { useMemo } from 'react'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { computeZoneAnchors } from '@/lib/kit/anchors'
import { formatGBP } from '@/lib/config'
import type { SpotState } from '@/lib/types'

interface Props {
  geometry: THREE.BufferGeometry
  scale: number
  spots: SpotState[]
  /** Zone under the pointer, from the mesh's UV hit-test. Null hides the label. */
  hoveredZoneId: string | null
}

export function SpotPins({ geometry, scale, spots, hoveredZoneId }: Props) {
  // Anchors are a one-off walk of the mesh, so keep them keyed to the geometry rather
  // than recomputing as the hover moves.
  const anchors = useMemo(() => computeZoneAnchors(geometry), [geometry])

  const anchor = useMemo(
    () => (hoveredZoneId ? anchors.find((a) => a.zoneId === hoveredZoneId) : undefined),
    [anchors, hoveredZoneId],
  )
  const spot = useMemo(
    () => (hoveredZoneId ? spots.find((s) => s.zoneId === hoveredZoneId) : undefined),
    [spots, hoveredZoneId],
  )

  // Lift the label off the surface so it reads as floating above the shirt, not printed
  // on it. Only the hovered zone renders, and a zone can only be hovered while it faces
  // the camera, so no back-facing cull is needed.
  const position = useMemo(() => {
    if (!anchor) return null
    return anchor.position
      .clone()
      .addScaledVector(anchor.normal, 0.055)
      .multiplyScalar(scale)
  }, [anchor, scale])

  if (!anchor || !spot || !position) return null

  const claimed = !!spot.leader
  const unavailable = !spot.sellable || spot.closed

  return (
    <Html position={position} center zIndexRange={[25, 0]} style={{ pointerEvents: 'none' }}>
      <div className="pointer-events-none flex w-max max-w-[240px] items-center gap-2 rounded-xl border border-black/10 bg-white/95 py-1.5 pl-1.5 pr-2.5 shadow-[0_4px_14px_rgba(0,0,0,0.18)] backdrop-blur">
        {claimed && spot.leader?.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={spot.leader.logoUrl}
            alt=""
            className="h-7 w-7 shrink-0 rounded-lg object-contain"
          />
        ) : (
          <span
            className={`h-7 w-7 shrink-0 rounded-lg ${
              claimed
                ? 'bg-stone-800'
                : 'border border-dashed border-stone-400 bg-stone-100'
            }`}
            aria-hidden
          />
        )}

        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate text-[10px] font-bold uppercase tracking-wide text-stone-500">
            {spot.label}
          </span>
          <span className="nums text-[13px] font-bold text-stone-900">
            {formatGBP(spot.highBid ?? spot.floor)}
            <span className="ml-1 text-[10px] font-medium text-stone-500">
              {claimed ? 'top bid' : 'opening'}
            </span>
          </span>
          <span className="truncate text-[10px] font-medium text-stone-500">
            {unavailable
              ? spot.closed
                ? 'Closed'
                : (spot.reservedNote ?? 'Reserved')
              : `Click to bid ${formatGBP(spot.minNextBid)}`}
          </span>
        </span>
      </div>
    </Html>
  )
}
