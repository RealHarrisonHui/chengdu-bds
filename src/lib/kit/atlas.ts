/**
 * UV atlas layout.
 *
 * These rects are *measured from the shirt model*, not chosen. `assets/tshirt-draco.glb`
 * arrives already UV-unwrapped from Blender into five islands, and `npm run prepare:model`
 * prints their bounding boxes; the numbers below are those boxes.
 *
 * That the model's own unwrap happens to suit this app is the whole reason the swap was
 * cheap. Three properties held:
 *   - v runs top-down (corr(v, world y) = -0.998), matching our `flipY = false` upload,
 *     so no vertical flip is needed anywhere.
 *   - Texel density is near-uniform (~2000 px per world unit, anisotropy 0.95-1.0 on
 *     every island), so a logo drawn into a square pixel rect stays square on the mesh.
 *   - The front and back islands are mirrored relative to each other, so text composited
 *     left-to-right reads correctly from both sides.
 *
 * Because the islands are disjoint rectangles, a sponsor zone stays a plain pixel rect
 * on the canvas and click hit-testing stays a UV lookup — same as when the mesh was
 * generated in code, but now on a mesh that looks like a shirt.
 *
 * If the model is ever replaced, re-run `npm run prepare:model` and paste the new rects
 * here. `npm run check:geometry` fails if they drift from the mesh.
 */

import type { Panel } from '../zones'

export const ATLAS_SIZE = 2048

/** [x, y, w, h] in normalised atlas space, origin top-left. */
export type AtlasRect = readonly [number, number, number, number]

export const ATLAS: Record<Panel, AtlasRect> = {
  // Torso front and back: the two big islands, each ~49% x 70% of the sheet.
  front: [0.0149, 0.0181, 0.4854, 0.7005],
  back: [0.505, 0.0205, 0.4842, 0.6981],
  // Sleeves: cone unwraps sitting side by side below the torso.
  sleeveL: [0.0149, 0.7229, 0.3686, 0.2139],
  sleeveR: [0.3882, 0.7258, 0.3664, 0.211],
  // Collar: a thin strip along the bottom. Not sellable, but it needs kit colour
  // rather than whatever the surrounding canvas happens to hold.
  collar: [0.0234, 0.9442, 0.4578, 0.0366],
}

/** Pixel rect of a panel within the atlas. */
export function panelPixels(panel: Panel, size = ATLAS_SIZE) {
  const [x, y, w, h] = ATLAS[panel]
  return { x: x * size, y: y * size, w: w * size, h: h * size }
}

/**
 * Pixel rect of a zone, given its rect is relative to its panel.
 * This is the single conversion that keeps zones.ts, the compositor and raycast
 * hit-testing agreeing with each other.
 */
export function zonePixels(
  panel: Panel,
  rect: readonly [number, number, number, number],
  size = ATLAS_SIZE,
) {
  const p = panelPixels(panel, size)
  return {
    x: p.x + rect[0] * p.w,
    y: p.y + rect[1] * p.h,
    w: rect[2] * p.w,
    h: rect[3] * p.h,
  }
}

/**
 * UV convention.
 *
 * The kit texture is uploaded with `flipY = false`, so a mesh UV maps *directly* onto
 * canvas pixels with no vertical flip: u → x, v → y, both top-down. Every helper below
 * and `toAtlas` in buildJersey.ts follow that one rule.
 *
 * Getting this wrong is quiet and ugly — the mesh still renders, it just samples the
 * wrong panel, so the torso ends up wearing the sleeve artwork. check-geometry.ts
 * asserts UVs against panel pixel rects to catch exactly that.
 */

/** Map a mesh UV to atlas pixel coordinates. */
export function uvToPixels(u: number, v: number, size = ATLAS_SIZE) {
  return { x: u * size, y: v * size }
}

/** Which panel a UV falls in, or null between panels. */
export function panelAtUv(u: number, v: number): Panel | null {
  for (const [panel, [rx, ry, rw, rh]] of Object.entries(ATLAS) as Array<
    [Panel, AtlasRect]
  >) {
    if (u >= rx && u < rx + rw && v >= ry && v < ry + rh) return panel
  }
  return null
}

/** Convert a UV into panel-local 0..1 coordinates. */
export function uvToPanelLocal(panel: Panel, u: number, v: number) {
  const [rx, ry, rw, rh] = ATLAS[panel]
  return { x: (u - rx) / rw, y: (v - ry) / rh }
}
