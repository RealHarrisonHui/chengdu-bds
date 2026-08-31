'use client'

import { Suspense, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { Canvas, useFrame, type ThreeEvent } from '@react-three/fiber'
import { OrbitControls, Environment, ContactShadows } from '@react-three/drei'
import * as THREE from 'three'
import { KIT_HALF_HEIGHT, KIT_SCALE, loadKitGeometry } from '@/lib/kit/loadKit'
import { panelAtUv, uvToPanelLocal } from '@/lib/kit/atlas'
import { KIT_COLOURS } from '@/lib/kit/pattern'
import { ZONES, type KitVariant } from '@/lib/zones'
import type { SpotState } from '@/lib/types'
import { useKitTexture, type KitPreview } from './useKitTexture'
import { SpotPins } from './SpotPins'

/**
 * Opening drift.
 *
 * A still shirt reads as a picture of a shirt, so nobody thinks to grab it — the caption
 * under the canvas says "drag to rotate" but it's 12px of muted text outside the frame.
 * Motion is what teaches depth without words: the thing turns, so it's an object, so it
 * can be turned further.
 *
 * Deliberately a bounded sweep rather than a spin. Continuous rotation fights the pins,
 * which are the actual point of this viewer — a sponsor trying to click "Chest Centre"
 * shouldn't have to chase it. So it swings out and eases back to dead-centre once, then
 * hands over for good.
 */
const DRIFT = {
  /** Peak swing either side of front-on. Enough to show the shirt has sides. */
  amplitudeRad: THREE.MathUtils.degToRad(26),
  /** One out-and-back, in seconds. Slow enough to read as deliberate, not a glitch. */
  periodSec: 6.5,
  /** Beat before it starts, so the shirt is seen face-on first. */
  delaySec: 0.9,
} as const

/**
 * The controls instance, derived from the component rather than imported.
 *
 * The class itself lives in `three-stdlib`, which is only here as a transitive dependency
 * of drei — importing it directly would tie this file to a package we never declared and
 * that a future drei release is free to drop.
 */
type KitControls = ComponentRef<typeof OrbitControls>

/**
 * "Drag to rotate", inside the frame.
 *
 * The caption under the canvas said this first, but it's 12px of muted text *outside* the
 * picture, so it reads as a footnote about the image rather than an instruction for it.
 * In-frame and styled like the kit toggle above it, it reads as part of the viewer's own
 * chrome — the same reason the toggle works where a caption wouldn't.
 *
 * `pointer-events-none` is essential: this sits over the mesh, and a pill that swallowed
 * the pointer would block drags and clicks on the very spots it is advertising.
 *
 * `aria-hidden` because the caption below carries the same sentence as real text, and the
 * shirt is not keyboard-operable anyway — announcing a mouse instruction twice to a screen
 * reader would be noise, not help.
 */
function DragHint({ visible }: { visible: boolean }) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute inset-x-0 bottom-3 flex justify-center transition-opacity duration-500 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <span className="flex items-center gap-1.5 rounded-full border border-line bg-surface/90 px-3 py-1.5 text-xs font-semibold shadow-sm backdrop-blur">
        {/* Two chevrons around a grip: a rotate affordance that needs no colour to read. */}
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 9 1.5 12 4 15" />
          <path d="M20 9 22.5 12 20 15" />
          <circle cx="12" cy="12" r="3.2" />
        </svg>
        Drag to rotate
      </span>
    </div>
  )
}

/**
 * Standing banner while try-on mode is on.
 *
 * Separate from `DragHint`, which retires once the visitor rotates the shirt. This one has
 * to persist: try-on mode changes what clicking a spot *does*, and an instruction that
 * faded out would leave the viewer in a silently different state. It sits bottom-centre and
 * takes no pointer events, so it never blocks the zones it is describing.
 */
function TryOnBanner() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-3"
    >
      <span className="flex items-center gap-1.5 rounded-full border border-amber-400/60 bg-amber-50/95 px-3 py-1.5 text-center text-xs font-semibold text-amber-900 shadow-sm backdrop-blur">
        Try-on mode — click any spot to place your logo, free
      </span>
    </div>
  )
}


/**
 * Swings the camera out and back once, then stops for good.
 *
 * Drives the azimuth directly instead of using OrbitControls' own `autoRotate`, for two
 * reasons. `autoRotate` only spins — there's no "sweep once and settle". And drei's
 * OrbitControls calls `controls.update()` with no argument, which sends three.js down the
 * branch of `_getAutoRotationAngle` that advances by a *fixed step per frame* rather than
 * by elapsed time, so the same setting drifts at double speed on a 120Hz display. Using
 * the frame delta here keeps the motion identical on any monitor.
 */
function OpeningDrift({
  controlsRef,
}: {
  controlsRef: React.RefObject<KitControls | null>
}) {
  const elapsed = useRef(0)
  const done = useRef(false)
  const baseAzimuth = useRef<number | null>(null)
  /** Resolved on the first frame, where `window` definitely exists. */
  const allowed = useRef<boolean | null>(null)

  /**
   * Cancel straight off the controls rather than through React state.
   *
   * This is the part that has to be reliable: the drift writes the azimuth every frame, so
   * until it stops it overrides whatever the visitor's drag just did. An earlier version
   * routed the cancel through a `useState` flag and did not work — the stop waits on a
   * re-render reaching this component's frame callback, and by then the sweep had already
   * fought the pointer and run itself out. Flipping a ref from the controls' own `start`
   * event — which three.js fires on pointer-down, touch and wheel — takes effect on the
   * very next frame with nothing in between.
   */
  useEffect(() => {
    const controls = controlsRef.current
    if (!controls) return
    const stop = () => {
      done.current = true
    }
    controls.addEventListener('start', stop)
    return () => controls.removeEventListener('start', stop)
  }, [controlsRef])

  useFrame((_, delta) => {
    const controls = controlsRef.current
    if (!controls || done.current) return

    // Checked here rather than in an effect: this only ever runs client-side, so there's no
    // SSR guard needed and no state to set — a motion preference that flips mid-visit isn't
    // worth a listener for a one-off opening animation.
    if (allowed.current === null) {
      allowed.current = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    }
    if (!allowed.current) {
      done.current = true
      return
    }

    // Whatever the camera starts at is the centre of the swing, so this composes with the
    // initial camera position rather than snapping away from it.
    if (baseAzimuth.current === null) {
      baseAzimuth.current = controls.getAzimuthalAngle()
    }

    // A long frame (tab restored from background, or a slow first paint) would otherwise
    // jump the shirt across the swing.
    elapsed.current += Math.min(delta, 1 / 30)

    const t = elapsed.current - DRIFT.delaySec
    if (t <= 0) return

    if (t >= DRIFT.periodSec) {
      // Land exactly where it started rather than a hair off, then never touch it again.
      controls.setAzimuthalAngle(baseAzimuth.current)
      controls.update()
      done.current = true
      return
    }

    // A full sine period: 0 → peak → 0 → trough → 0. Ends at rest with zero velocity,
    // which is what makes it stop rather than halt.
    const phase = (t / DRIFT.periodSec) * Math.PI * 2
    controls.setAzimuthalAngle(
      baseAzimuth.current + Math.sin(phase) * DRIFT.amplitudeRad,
    )
    controls.update()
  })

  return null
}

/** Resolve a UV hit to a zone id, via the panel it lands in. */
function zoneAtUv(u: number, v: number): string | null {
  const panel = panelAtUv(u, v)
  if (!panel) return null
  const local = uvToPanelLocal(panel, u, v)
  for (const zone of ZONES) {
    if (zone.panel !== panel) continue
    const [zx, zy, zw, zh] = zone.rect
    if (
      local.x >= zx &&
      local.x <= zx + zw &&
      local.y >= zy &&
      local.y <= zy + zh
    ) {
      return zone.id
    }
  }
  return null
}

interface KitMeshProps {
  variant: KitVariant
  spots: SpotState[]
  squadNumber: string
  showHints: boolean
  focusZoneId: string | null
  /** Free try-on entries: drawn on the texture only, never added to `spots`. */
  previews: KitPreview[]
  /** Zone under the pointer right now. Drives the hover label. */
  hoveredZoneId: string | null
  onZoneHover: (zoneId: string | null) => void
  onZoneClick: (zoneId: string) => void
}

function KitMesh({
  variant,
  spots,
  squadNumber,
  showHints,
  focusZoneId,
  previews,
  hoveredZoneId,
  onZoneHover,
  onZoneClick,
}: KitMeshProps) {
  const [geometry, setGeometry] = useState<THREE.BufferGeometry | null>(null)

  useEffect(() => {
    let live = true
    loadKitGeometry().then(
      (g) => {
        if (live) setGeometry(g)
      },
      (err) => console.error('kit model failed to load', err),
    )
    return () => {
      live = false
    }
  }, [])

  const texture = useKitTexture({
    variant,
    spots,
    squadNumber,
    showHints,
    focusZoneId,
    previews,
  })

  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: texture ?? undefined,
        // Woven polyester: matte, with a hint of sheen rather than a plastic highlight.
        roughness: 0.72,
        metalness: 0.02,
        // The garment is an open shell (neck, cuffs, hem), so back faces show.
        side: THREE.DoubleSide,
        color: texture ? 0xffffff : KIT_COLOURS[variant].base,
      }),
    [texture, variant],
  )

  useEffect(() => () => material.dispose(), [material])

  const handleMove = (e: ThreeEvent<PointerEvent>) => {
    if (!e.uv) return
    const zone = zoneAtUv(e.uv.x, e.uv.y)
    onZoneHover(zone)
    // Only claim the pointer when it's actually over a spot, so orbiting stays smooth.
    if (zone) e.stopPropagation()
  }

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (!e.uv) return
    const zone = zoneAtUv(e.uv.x, e.uv.y)
    if (zone) {
      e.stopPropagation()
      onZoneClick(zone)
    }
  }

  if (!geometry) return null

  return (
    <>
      <mesh
        geometry={geometry}
        material={material}
        scale={KIT_SCALE}
        castShadow
        receiveShadow
        onPointerMove={handleMove}
        onPointerOut={() => onZoneHover(null)}
        onClick={handleClick}
      />
      <SpotPins
        geometry={geometry}
        scale={KIT_SCALE}
        spots={spots}
        hoveredZoneId={hoveredZoneId}
      />
    </>
  )
}

export interface KitViewerProps {
  spots: SpotState[]
  variant: KitVariant
  onVariantChange: (v: KitVariant) => void
  onZoneClick?: (zoneId: string) => void
  focusZoneId?: string | null
  showHints?: boolean
  squadNumber?: string
  className?: string
  /**
   * Free try-on entries — a logo or a name per zone.
   *
   * Reaches the texture only — see `useKitTexture`. Nothing about the auction changes, so
   * the pins and the spot list keep telling the truth while a visitor's own artwork is on
   * the shirt.
   */
  previews?: KitPreview[]
  /**
   * Try-on mode. Turns the header button into an active state and swaps the hint copy.
   *
   * The viewer doesn't own this: clicking a spot opens a different dialog depending on it,
   * which is the page's decision, so the flag and its toggle live above.
   */
  tryOnMode?: boolean
  onTryOnModeChange?: (on: boolean) => void
}

export function KitViewer({
  spots,
  variant,
  onVariantChange,
  onZoneClick,
  focusZoneId = null,
  showHints = true,
  squadNumber = '9',
  className,
  previews = [],
  tryOnMode = false,
  onTryOnModeChange,
}: KitViewerProps) {
  const [hovered, setHovered] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const controlsRef = useRef<KitControls | null>(null)

  /**
   * The hint retires once the visitor has rotated the shirt themselves.
   *
   * Named `dragHint…` rather than `showHint` on purpose: `showHints` is already a prop on
   * this component meaning the dashed price outlines on unsold zones, and two names that
   * differ by one letter for unrelated things is a bug waiting to happen.
   *
   * Unlike the drift's cancel this can safely be React state: nothing is being overridden
   * frame by frame, so a re-render is soon enough, and the fade wants a rendered class
   * change anyway.
   */
  const [dragHintVisible, setDragHintVisible] = useState(true)

  return (
    <div ref={wrapRef} className={`relative ${className ?? ''}`}>
      <Canvas
        camera={{ position: [0, 0.15, 2.6], fov: 38 }}
        dpr={[1, 2]}
        shadows
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        style={{ cursor: hovered ? 'pointer' : 'grab', touchAction: 'none' }}
      >
        {/* Matches the page, so the shirt sits on the paper rather than in a box. */}
        <color attach="background" args={['#f6f6f4']} />
        <ambientLight intensity={0.85} />
        <directionalLight position={[3, 4, 5]} intensity={1.15} castShadow />
        <directionalLight position={[-4, 2, -3]} intensity={0.45} />

        <Suspense fallback={null}>
          <KitMesh
            variant={variant}
            spots={spots}
            squadNumber={squadNumber}
            showHints={showHints}
            focusZoneId={focusZoneId ?? hovered}
            previews={previews}
            hoveredZoneId={hovered}
            onZoneHover={setHovered}
            onZoneClick={(z) => onZoneClick?.(z)}
          />
          <Environment preset="city" />
        </Suspense>

        {/* Sits just under the hem, which moves with KIT_SCALE. */}
        <ContactShadows
          position={[0, -KIT_HALF_HEIGHT - 0.04, 0]}
          opacity={0.22}
          scale={2.6}
          blur={2.4}
          far={1.4}
        />
        <OrbitControls
          ref={controlsRef}
          // Fires on pointer-down, touch and wheel — so the hint retires the moment the
          // visitor takes over, whichever way they do it.
          onStart={() => setDragHintVisible(false)}
          enablePan={false}
          minDistance={1.6}
          maxDistance={4.2}
          minPolarAngle={Math.PI * 0.15}
          maxPolarAngle={Math.PI * 0.85}
          enableDamping
          dampingFactor={0.08}
        />
        <OpeningDrift controlsRef={controlsRef} />
      </Canvas>

      {/* While try-on mode is on its banner replaces the drag hint, so the two never stack. */}
      {tryOnMode ? <TryOnBanner /> : <DragHint visible={dragHintVisible} />}

      {/* Try-on toggle, top right.
          Deliberately a labelled button rather than an icon: this mode is the feature most
          visitors don't know exists, and a camera or eye glyph would need decoding.

          "free" is on the button rather than only in the banner below, because the banner is
          only visible *after* the mode is on. Before clicking, this button is the sole thing
          a visitor sees, and it sits among bid amounts and a countdown — so the unspoken
          question is whether this costs or commits them to anything. It costs nothing to
          answer here: at 102px this is narrower than the "See your logo" it replaced.

          The label is identical in both states. An earlier version read "See your logo" when
          off and "Try-on on" when on, which mixed an invitation with a state readout (and
          stuttered on "on…on"). State is carried by the amber fill and `aria-pressed`, plus
          the banner, so the text has no need to move. */}
      {onTryOnModeChange && (
        <div className="absolute right-3 top-3">
          <button
            type="button"
            onClick={() => onTryOnModeChange(!tryOnMode)}
            aria-pressed={tryOnMode}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-sm backdrop-blur transition ${
              tryOnMode
                ? 'border-amber-400 bg-amber-400 text-amber-950'
                : 'border-line bg-surface/90 text-foreground hover:bg-surface'
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              {/* A shirt outline: the thing your logo goes on. */}
              <path d="M8 3 4 5.5V10l2.5 1V21h11V11L20 10V5.5L16 3l-4 2.5L8 3Z" />
            </svg>
            Try it free
          </button>
        </div>
      )}

      {/* Kit toggle. One spot buys both kits, so this is a preview, not a choice. */}
      <div className="absolute left-3 top-3 flex rounded-full border border-line bg-surface/90 p-0.5 shadow-sm backdrop-blur">
        {(['outfield', 'keeper'] as KitVariant[]).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => onVariantChange(v)}
            aria-pressed={variant === v}
            className={`rounded-full px-3 py-1 text-xs font-semibold capitalize transition ${
              variant === v
                ? 'bg-foreground text-white'
                : 'text-muted hover:text-foreground'
            }`}
          >
            {v}
          </button>
        ))}
      </div>
    </div>
  )
}

export default KitViewer
