/**
 * Zone anchors: where each sponsor spot sits in 3D.
 *
 * The zone list is authored in UV space (a rect on a named panel), which is all the
 * compositor and raycast hit-testing need. Pins are the exception: to float a price and
 * a Claim button next to a spot, we need that zone's position in *world* space so it can
 * be projected to screen coordinates each frame.
 *
 * There's no closed-form inverse of a UV unwrap, so this walks the mesh once and finds,
 * per zone, the triangle whose UVs contain the zone centre — then barycentric-interpolates
 * the vertex positions to get the point on the surface. Done once per geometry and cached.
 */

import * as THREE from 'three'
import { ATLAS } from './atlas'
import { ZONES, type Zone } from '../zones'

export interface ZoneAnchor {
  zoneId: string
  /** Point on the mesh surface, in the geometry's own object space. */
  position: THREE.Vector3
  /** Outward surface normal there, used to hide pins that face away from the camera. */
  normal: THREE.Vector3
}

/** The zone's centre in atlas UV space. */
function zoneCentreUv(zone: Zone): [number, number] {
  const [rx, ry, rw, rh] = ATLAS[zone.panel]
  const [zx, zy, zw, zh] = zone.rect
  return [rx + (zx + zw / 2) * rw, ry + (zy + zh / 2) * rh]
}

/**
 * Barycentric coordinates of a point in a 2D triangle, or null if degenerate.
 * Returned even when outside the triangle; the caller decides via the tolerance.
 */
function barycentric(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
): [number, number, number] | null {
  const v0x = bx - ax, v0y = by - ay
  const v1x = cx - ax, v1y = cy - ay
  const den = v0x * v1y - v1x * v0y
  if (Math.abs(den) < 1e-12) return null
  const v2x = px - ax, v2y = py - ay
  const v = (v2x * v1y - v1x * v2y) / den
  const w = (v0x * v2y - v2x * v0y) / den
  return [1 - v - w, v, w]
}

/**
 * Find the surface point for every zone.
 *
 * Single pass over the triangles: for each one, test all still-unresolved zones against
 * it. Zones resolve on the triangle that contains their centre; `bestError` keeps the
 * closest near-miss so a centre landing in a sliver of UV gap still anchors sensibly
 * rather than not at all.
 */
export function computeZoneAnchors(geometry: THREE.BufferGeometry): ZoneAnchor[] {
  const pos = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  const nrm = geometry.getAttribute('normal')
  const index = geometry.getIndex()
  if (!pos || !uv || !index) return []

  const targets = ZONES.map((zone) => {
    const [u, v] = zoneCentreUv(zone)
    return { zone, u, v, bary: null as [number, number, number] | null, tri: -1, bestError: Infinity }
  })

  for (let t = 0; t < index.count; t += 3) {
    const i0 = index.getX(t)
    const i1 = index.getX(t + 1)
    const i2 = index.getX(t + 2)
    const au = uv.getX(i0), av = uv.getY(i0)
    const bu = uv.getX(i1), bv = uv.getY(i1)
    const cu = uv.getX(i2), cv = uv.getY(i2)

    for (const target of targets) {
      if (target.bestError === 0) continue
      const bary = barycentric(target.u, target.v, au, av, bu, bv, cu, cv)
      if (!bary) continue
      // How far outside the triangle the point falls; 0 means inside.
      const error = Math.max(0, -bary[0]) + Math.max(0, -bary[1]) + Math.max(0, -bary[2])
      if (error < target.bestError) {
        target.bestError = error
        target.bary = bary
        target.tri = t
      }
    }
  }

  const anchors: ZoneAnchor[] = []
  const vertex = new THREE.Vector3()
  const normal = new THREE.Vector3()

  for (const target of targets) {
    if (!target.bary || target.tri < 0) continue
    const [w0, w1, w2] = target.bary
    const weights = [w0, w1, w2]
    const position = new THREE.Vector3()
    normal.set(0, 0, 0)

    for (let k = 0; k < 3; k++) {
      const vi = index.getX(target.tri + k)
      vertex.fromBufferAttribute(pos, vi)
      position.addScaledVector(vertex, weights[k])
      if (nrm) {
        vertex.fromBufferAttribute(nrm, vi)
        normal.addScaledVector(vertex, weights[k])
      }
    }

    anchors.push({
      zoneId: target.zone.id,
      position,
      normal: normal.lengthSq() > 0 ? normal.normalize().clone() : new THREE.Vector3(0, 0, 1),
    })
  }

  return anchors
}
