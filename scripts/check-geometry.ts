/**
 * Headless geometry check.
 *
 * The mesh and the atlas have to agree, and a mismatch shows up as logos landing in the
 * wrong place — much cheaper to catch here than by eye in the browser.
 *
 * Now that the shirt is an imported model rather than generated in code, this is a real
 * check against a real asset: it reads `public/models/kit-shirt.glb`, rediscovers its UV
 * islands, and asserts they still match the rects hard-coded in `ATLAS`. Re-exporting
 * the model with a different unwrap fails here rather than silently misplacing artwork.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { BufferGeometry, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import {
  ATLAS,
  panelAtUv,
  panelPixels,
  uvToPanelLocal,
  uvToPixels,
} from '../src/lib/kit/atlas'
import { ALL_PANELS, ZONES, type Panel } from '../src/lib/zones'

const MODEL = resolve(__dirname, '../public/models/kit-shirt.glb')

let failures = 0
function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    console.log(`  ok    ${label}`)
  } else {
    failures++
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

/** Parse the GLB off disk. GLTFLoader.parse works headlessly for a buffer with no images. */
function loadGeometry(): Promise<BufferGeometry> {
  const buf = readFileSync(MODEL)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  return new Promise((res, rej) => {
    new GLTFLoader().parse(
      ab as ArrayBuffer,
      '',
      (gltf) => {
        let geo: BufferGeometry | null = null
        gltf.scene.traverse((child) => {
          const mesh = child as { isMesh?: boolean; geometry?: BufferGeometry }
          if (!geo && mesh.isMesh && mesh.geometry) geo = mesh.geometry
        })
        if (geo) res(geo)
        else rej(new Error('no mesh in model'))
      },
      rej,
    )
  })
}

/** Connected components of the mesh, which for this model are its UV islands. */
function islands(geo: BufferGeometry): number[][] {
  const count = geo.getAttribute('position').count
  const idx = geo.getIndex()!
  const parent = new Int32Array(count)
  for (let i = 0; i < count; i++) parent[i] = i
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]]
      a = parent[a]
    }
    return a
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }
  for (let i = 0; i < idx.count; i += 3) {
    union(idx.getX(i), idx.getX(i + 1))
    union(idx.getX(i + 1), idx.getX(i + 2))
  }
  const groups = new Map<number, number[]>()
  for (let i = 0; i < count; i++) {
    const r = find(i)
    let g = groups.get(r)
    if (!g) groups.set(r, (g = []))
    g.push(i)
  }
  return [...groups.values()].filter((g) => g.length > 50).sort((a, b) => b.length - a.length)
}

async function main() {
  const geo = await loadGeometry()
  const pos = geo.getAttribute('position')
  const uv = geo.getAttribute('uv')
  const norm = geo.getAttribute('normal')
  const idx = geo.getIndex()

  console.log('mesh:')
  check('has vertices', pos.count > 0, `${pos.count}`)
  check('has UVs', !!uv && uv.count === pos.count)
  check('has normals', !!norm && norm.count === pos.count)
  check('indexed', !!idx && idx.count > 0, `${idx?.count ?? 0} indices`)
  check('index count divisible by 3', !!idx && idx.count % 3 === 0)

  let nan = 0
  for (let i = 0; i < pos.array.length; i++) {
    if (!Number.isFinite(pos.array[i])) nan++
  }
  check('no NaN positions', nan === 0, `${nan} found`)

  let uvOut = 0
  for (let i = 0; i < uv.array.length; i++) {
    const val = uv.array[i]
    if (!Number.isFinite(val) || val < -0.001 || val > 1.001) uvOut++
  }
  check('UVs within 0..1', uvOut === 0, `${uvOut} outside`)

  let bad = 0
  if (idx) {
    for (let i = 0; i < idx.count; i++) {
      const v = idx.getX(i)
      if (v < 0 || v >= pos.count) bad++
    }
  }
  check('indices in range', bad === 0, `${bad} out of range`)

  geo.computeBoundingBox()
  const size = geo.boundingBox!.getSize(new Vector3())
  check(
    'non-degenerate bounds',
    size.x > 0.05 && size.y > 0.05 && size.z > 0.02,
    `${size.x.toFixed(2)}×${size.y.toFixed(2)}×${size.z.toFixed(2)}`,
  )

  /**
   * The check that actually matters: every panel rect in ATLAS must correspond to a real
   * UV island on the mesh. If someone re-exports the model with a different unwrap, the
   * rects drift and sponsor logos land in the wrong place — silently, because the mesh
   * still renders.
   */
  console.log('\nATLAS rects vs the model\'s UV islands:')
  const islandGroups = islands(geo)
  /** UV bounding box of an island, in the same [x, y, w, h] form as ATLAS. */
  const rectOf = (group: number[]) => {
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const i of group) {
      const u = uv.getX(i)
      const v = uv.getY(i)
      if (u < u0) u0 = u
      if (u > u1) u1 = u
      if (v < v0) v0 = v
      if (v > v1) v1 = v
    }
    return [u0, v0, u1 - u0, v1 - v0] as const
  }
  const found = islandGroups.map((group) => ({ verts: group.length, rect: rectOf(group) }))
  check(`model has ${ALL_PANELS.length} UV islands`, found.length === ALL_PANELS.length, `found ${found.length}`)

  for (const panel of ALL_PANELS) {
    const want = ATLAS[panel]
    // Match by rect rather than by order: island ordering is an artefact of vertex
    // indices, but the rect is the thing the compositor relies on.
    const match = found.find(
      (i) =>
        Math.abs(i.rect[0] - want[0]) < 0.005 &&
        Math.abs(i.rect[1] - want[1]) < 0.005 &&
        Math.abs(i.rect[2] - want[2]) < 0.005 &&
        Math.abs(i.rect[3] - want[3]) < 0.005,
    )
    check(
      `panel "${panel}" matches an island on the mesh`,
      !!match,
      match
        ? ''
        : `ATLAS has [${want.map((n) => n.toFixed(4)).join(', ')}], mesh islands are ` +
          found.map((i) => `[${i.rect.map((n) => n.toFixed(4)).join(', ')}]`).join(' '),
    )
  }

  // Panels must not overlap in the atlas, or one panel's artwork bleeds onto another.
  console.log('\npanel rects:')
  for (let i = 0; i < ALL_PANELS.length; i++) {
    for (let j = i + 1; j < ALL_PANELS.length; j++) {
      const a = ATLAS[ALL_PANELS[i]]
      const b = ATLAS[ALL_PANELS[j]]
      const overlap =
        a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
      check(`${ALL_PANELS[i]} does not overlap ${ALL_PANELS[j]}`, !overlap)
    }
  }

  /** The island whose UV rect matches a panel, so a test can look at just that panel. */
  const islandFor = (panel: Panel) => {
    const want = ATLAS[panel]
    return islandGroups.find((g) => {
      const r = rectOf(g)
      return (
        Math.abs(r[0] - want[0]) < 0.005 &&
        Math.abs(r[1] - want[1]) < 0.005 &&
        Math.abs(r[2] - want[2]) < 0.005 &&
        Math.abs(r[3] - want[3]) < 0.005
      )
    })
  }

  /** Vertex of an island scoring highest on `score` — used to pick landmarks. */
  const pick = (group: number[], score: (x: number, y: number, z: number) => number) => {
    let best = group[0]
    let bestScore = -Infinity
    for (const i of group) {
      const s = score(pos.getX(i), pos.getY(i), pos.getZ(i))
      if (s > bestScore) {
        bestScore = s
        best = i
      }
    }
    return best
  }

  /**
   * Orientation. The texture is uploaded with `flipY = false`, so v must run top-down:
   * a vertex high on the body needs a *smaller* v than one low on it. Getting this
   * backwards renders the kit upside down, and only on the texture — the mesh looks fine.
   *
   * Scoped to the front torso island: the collar is a separate island higher up the body,
   * so searching the whole mesh for "highest vertex" finds the collar and proves nothing
   * about the torso's own v direction.
   */
  console.log('\norientation:')
  const frontIsland = islandFor('front')
  if (frontIsland) {
    const shoulder = pick(frontIsland, (_x, y) => y)
    const hem = pick(frontIsland, (_x, y) => -y)
    check(
      'v runs top-down on the torso (shoulder above hem in the texture)',
      uv.getY(shoulder) < uv.getY(hem),
      `shoulder y ${pos.getY(shoulder).toFixed(3)} → v ${uv.getY(shoulder).toFixed(3)}, ` +
        `hem y ${pos.getY(hem).toFixed(3)} → v ${uv.getY(hem).toFixed(3)}`,
    )
  } else {
    check('front island found for orientation check', false)
  }

  /**
   * Front and back must be mirrored relative to each other. That is what lets the
   * compositor draw text left-to-right once and have it read correctly from both sides —
   * and it means a bidder's logo isn't laterally flipped on the back.
   *
   * Both islands are checked in their own panel-local space: the same physical side of the
   * body (+x) should land near opposite edges of the two panels.
   */
  const backIsland = islandFor('back')
  if (frontIsland && backIsland) {
    const fr = pick(frontIsland, (x) => x)
    const bk = pick(backIsland, (x) => x)
    const frLocal = uvToPanelLocal('front', uv.getX(fr), uv.getY(fr))
    const bkLocal = uvToPanelLocal('back', uv.getX(bk), uv.getY(bk))
    check(
      'front and back are mirrored (+x lands on opposite panel edges)',
      Math.abs(frLocal.x - bkLocal.x) > 0.5,
      `+x is at front local x ${frLocal.x.toFixed(2)}, back local x ${bkLocal.x.toFixed(2)}`,
    )
  }

  // Zones must sit inside their panel and not overlap a sibling on the same panel.
  console.log('\nzones:')
  for (const z of ZONES) {
    const [x, y, w, h] = z.rect
    check(`${z.id}: rect inside panel`, x >= 0 && y >= 0 && x + w <= 1 && y + h <= 1)
  }
  for (let i = 0; i < ZONES.length; i++) {
    for (let j = i + 1; j < ZONES.length; j++) {
      const a = ZONES[i]
      const b = ZONES[j]
      if (a.panel !== b.panel) continue
      const overlap =
        a.rect[0] < b.rect[0] + b.rect[2] &&
        b.rect[0] < a.rect[0] + a.rect[2] &&
        a.rect[1] < b.rect[1] + b.rect[3] &&
        b.rect[1] < a.rect[1] + a.rect[3]
      check(`${a.id} does not overlap ${b.id}`, !overlap)
    }
  }

  /**
   * Every sellable zone must land on geometry. A zone over a hole in the unwrap would be
   * sold and paid for, then never appear on the shirt — the worst failure here.
   *
   * This asks the exact question that matters: is each sample point inside some triangle
   * of the mesh? An earlier version tested proximity to a *vertex* instead, which is only
   * a proxy — the torso is tessellated coarsely enough in the middle that a point can sit
   * comfortably inside a large triangle while being a cell or two from any of its corners.
   * That made the result depend on how the sample grid happened to land relative to the
   * tessellation, so moving a zone that was still fully on the shirt could fail the check.
   */
  console.log('\nzone coverage on the mesh:')
  /** UV-space triangles, with a bounding box each so the point test can reject fast. */
  const uvTris: Array<{
    ax: number; ay: number; bx: number; by: number; cx: number; cy: number
    minU: number; maxU: number; minV: number; maxV: number
  }> = []
  if (idx) {
    for (let t = 0; t < idx.count; t += 3) {
      const i0 = idx.getX(t), i1 = idx.getX(t + 1), i2 = idx.getX(t + 2)
      const ax = uv.getX(i0), ay = uv.getY(i0)
      const bx = uv.getX(i1), by = uv.getY(i1)
      const cx = uv.getX(i2), cy = uv.getY(i2)
      uvTris.push({
        ax, ay, bx, by, cx, cy,
        minU: Math.min(ax, bx, cx), maxU: Math.max(ax, bx, cx),
        minV: Math.min(ay, by, cy), maxV: Math.max(ay, by, cy),
      })
    }
  }

  /** Is this UV covered by any triangle of the mesh? */
  const onMesh = (u: number, v: number) => {
    for (const t of uvTris) {
      if (u < t.minU || u > t.maxU || v < t.minV || v > t.maxV) continue
      const den = (t.by - t.cy) * (t.ax - t.cx) + (t.cx - t.bx) * (t.ay - t.cy)
      if (Math.abs(den) < 1e-14) continue
      const w0 = ((t.by - t.cy) * (u - t.cx) + (t.cx - t.bx) * (v - t.cy)) / den
      const w1 = ((t.cy - t.ay) * (u - t.cx) + (t.ax - t.cx) * (v - t.cy)) / den
      const w2 = 1 - w0 - w1
      if (w0 >= -1e-9 && w1 >= -1e-9 && w2 >= -1e-9) return true
    }
    return false
  }

  for (const z of ZONES) {
    const [ax, ay, aw, ah] = ATLAS[z.panel]
    const [zx, zy, zw, zh] = z.rect
    // A denser grid than the old check could afford, since each sample is now exact.
    const N = 12
    let hit = 0
    let total = 0
    for (let sy = 0; sy <= N; sy++) {
      for (let sx = 0; sx <= N; sx++) {
        const u = ax + (zx + (zw * sx) / N) * aw
        const v = ay + (zy + (zh * sy) / N) * ah
        total++
        if (onMesh(u, v)) hit++
      }
    }
    // Every sample should land on the shirt. The tolerance covers only the seam a sample
    // exactly on the panel's outer edge can fall into.
    check(
      `${z.id}: sits on mesh geometry`,
      hit / total > 0.98,
      `${((hit / total) * 100).toFixed(0)}% of samples on mesh`,
    )
  }

  // Round-trip: a point inside a zone's rect must resolve back to that zone's panel.
  console.log('\nhit-testing round-trip:')
  for (const z of ZONES) {
    const [x, y, w, h] = z.rect
    const cx = x + w / 2
    const cy = y + h / 2
    const [ax, ay, aw, ah] = ATLAS[z.panel]
    const u = ax + cx * aw
    const v = ay + cy * ah
    const panel = panelAtUv(u, v)
    const local = panel ? uvToPanelLocal(panel, u, v) : null
    check(
      `${z.id}: centre resolves to its own panel and rect`,
      panel === z.panel &&
        !!local &&
        Math.abs(local.x - cx) < 0.002 &&
        Math.abs(local.y - cy) < 0.002,
      `got panel ${panel}`,
    )
  }

  /**
   * The panel *names* must map to the right body parts.
   *
   * The rect check above proves ATLAS matches the mesh's islands; it does not prove we
   * labelled them correctly. Swapping the front and back rects would pass every check so
   * far and put the squad number on the chest. So verify each named island against
   * world-space geometry, which is the ground truth a rect can't encode.
   */
  console.log('\npanel names vs body parts:')
  const byPanel = new Map<Panel, { rect: readonly number[]; centroid: Vector3; vert: number }>()
  for (const panel of ALL_PANELS) {
    const group = islandFor(panel)
    if (!group) continue
    const centroid = new Vector3()
    for (const i of group) centroid.add(new Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)))
    centroid.divideScalar(group.length)
    byPanel.set(panel, { rect: rectOf(group), centroid, vert: group[0] })
  }
  check('every panel resolved to an island', byPanel.size === ALL_PANELS.length)

  const front = byPanel.get('front')
  const back = byPanel.get('back')
  const sleeveL = byPanel.get('sleeveL')
  const sleeveR = byPanel.get('sleeveR')
  const collar = byPanel.get('collar')

  if (front && back) {
    check(
      '"front" is the panel facing +z',
      front.centroid.z > back.centroid.z,
      `front z ${front.centroid.z.toFixed(3)}, back z ${back.centroid.z.toFixed(3)}`,
    )
  }
  if (sleeveL && sleeveR) {
    check(
      '"sleeveL" is on -x and "sleeveR" on +x',
      sleeveL.centroid.x < 0 && sleeveR.centroid.x > 0,
      `sleeveL x ${sleeveL.centroid.x.toFixed(3)}, sleeveR x ${sleeveR.centroid.x.toFixed(3)}`,
    )
    check(
      'sleeves sit outboard of the torso',
      Math.abs(sleeveL.centroid.x) > 0.1 && Math.abs(sleeveR.centroid.x) > 0.1,
    )
  }
  if (collar) {
    const highest = [...byPanel.values()].every(
      (p) => p === collar || p.centroid.y <= collar.centroid.y,
    )
    check('"collar" is the topmost island', highest, `collar y ${collar.centroid.y.toFixed(3)}`)
  }

  /**
   * Finally, a vertex from each island must land inside its panel's pixel rect. The atlas
   * helpers can agree with each other while all disagreeing with the canvas, so this
   * asserts against pixel coordinates directly.
   */
  console.log('\nUV → canvas pixels:')
  for (const [panel, info] of byPanel) {
    const u = uv.getX(info.vert)
    const v = uv.getY(info.vert)
    const px = uvToPixels(u, v)
    const want = panelPixels(panel)
    check(
      `${panel} geometry samples the "${panel}" pixel rect`,
      px.x >= want.x - 1 &&
        px.x <= want.x + want.w + 1 &&
        px.y >= want.y - 1 &&
        px.y <= want.y + want.h + 1,
      `UV (${u.toFixed(3)}, ${v.toFixed(3)}) → canvas (${px.x.toFixed(0)}, ${px.y.toFixed(0)})`,
    )
  }

  console.log(
    failures === 0 ? '\nAll geometry checks passed.' : `\n${failures} check(s) failed.`,
  )
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
