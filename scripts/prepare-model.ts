/**
 * Decode the vendored Draco-compressed shirt into a plain GLB the app can load with
 * no runtime decoder.
 *
 * Source: AriyanMLZM/threejs-react-TDesigner, src/assets/3d/tshirt.glb.
 *
 * `assets/tshirt-draco.glb` is 79KB but requires ~75KB (gzipped) of Draco decoder plus
 * a wasm fetch to open. Decoding once, here, trades that for a 455KB static file and
 * zero runtime dependencies — the better deal for a single asset that never changes.
 *
 * It also measures the model's UV islands and prints them, because `ATLAS` in
 * src/lib/kit/atlas.ts has to match them exactly. check-geometry.ts asserts that.
 *
 *   npm run prepare:model
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import draco3d from 'draco3d'

const ROOT = resolve(__dirname, '..')
const SRC = resolve(ROOT, 'assets/tshirt-draco.glb')
const OUT = resolve(ROOT, 'public/models/kit-shirt.glb')
const REPORT = resolve(ROOT, 'assets/kit-shirt.panels.json')

/** Only the fields this script reads; a GLB's JSON chunk has many more. */
interface GlbJson {
  meshes: Array<{
    primitives: Array<{
      extensions?: {
        KHR_draco_mesh_compression?: {
          bufferView: number
          attributes: Record<'POSITION' | 'NORMAL' | 'TEXCOORD_0', number>
        }
      }
    }>
  }>
  bufferViews: Array<{ byteOffset?: number; byteLength: number }>
}

interface GlbChunks {
  json: GlbJson
  bin: Buffer
}

/** Split a GLB container into its JSON and BIN chunks. */
function readGlb(buf: Buffer): GlbChunks {
  if (buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('not a GLB')
  const total = buf.readUInt32LE(8)
  let off = 12
  let json: GlbJson | null = null
  let bin: Buffer | null = null
  while (off < total) {
    const len = buf.readUInt32LE(off)
    const type = buf.toString('ascii', off + 4, off + 8)
    const body = buf.subarray(off + 8, off + 8 + len)
    if (type === 'JSON') json = JSON.parse(body.toString('utf8'))
    else if (type.startsWith('BIN')) bin = body
    off += 8 + len
  }
  if (!json || !bin) throw new Error('GLB missing JSON or BIN chunk')
  return { json, bin }
}

interface Mesh {
  pos: Float32Array
  norm: Float32Array
  uv: Float32Array
  idx: Uint32Array
}

/** Decode the single Draco-compressed primitive. */
async function decode({ json, bin }: GlbChunks): Promise<Mesh> {
  const prim = json.meshes[0].primitives[0]
  const ext = prim.extensions?.KHR_draco_mesh_compression
  if (!ext) throw new Error('primitive is not Draco-compressed')

  const view = json.bufferViews[ext.bufferView]
  const start = view.byteOffset ?? 0
  const comp = bin.subarray(start, start + view.byteLength)

  const draco = await draco3d.createDecoderModule({})
  const decoder = new draco.Decoder()
  const buffer = new draco.DecoderBuffer()
  buffer.Init(new Int8Array(comp), comp.length)

  const mesh = new draco.Mesh()
  const status = decoder.DecodeBufferToMesh(buffer, mesh)
  if (!status.ok()) throw new Error(`Draco decode failed: ${status.error_msg()}`)

  const count = mesh.num_points()

  /** Pull one float attribute out for every point, by the extension's unique id. */
  const attr = (uniqueId: number, components: number) => {
    const a = decoder.GetAttributeByUniqueId(mesh, uniqueId)
    const out = new draco.DracoFloat32Array()
    decoder.GetAttributeFloatForAllPoints(mesh, a, out)
    const arr = new Float32Array(count * components)
    for (let i = 0; i < arr.length; i++) arr[i] = out.GetValue(i)
    draco.destroy(out)
    return arr
  }

  const pos = attr(ext.attributes.POSITION, 3)
  const norm = attr(ext.attributes.NORMAL, 3)
  const uv = attr(ext.attributes.TEXCOORD_0, 2)

  const faces = mesh.num_faces()
  const idx = new Uint32Array(faces * 3)
  const face = new draco.DracoInt32Array()
  for (let f = 0; f < faces; f++) {
    decoder.GetFaceFromMesh(mesh, f, face)
    idx[f * 3] = face.GetValue(0)
    idx[f * 3 + 1] = face.GetValue(1)
    idx[f * 3 + 2] = face.GetValue(2)
  }
  draco.destroy(face)
  draco.destroy(mesh)
  draco.destroy(buffer)
  draco.destroy(decoder)

  return { pos, norm, uv, idx }
}

/** Write an uncompressed GLB with one mesh and one material. */
function writeGlb(m: Mesh, path: string) {
  // The shirt is well under 65k verts, so 16-bit indices halve the index buffer.
  const short = m.pos.length / 3 <= 65535
  const idx = short ? new Uint16Array(m.idx) : m.idx

  const pad4 = (n: number) => (n + 3) & ~3
  const parts = [m.pos, m.norm, m.uv, idx].map((a) =>
    Buffer.from(a.buffer, a.byteOffset, a.byteLength),
  )

  const views: Array<{ byteOffset: number; byteLength: number }> = []
  const padded: Buffer[] = []
  let off = 0
  for (const part of parts) {
    const block = Buffer.alloc(pad4(part.length))
    part.copy(block)
    views.push({ byteOffset: off, byteLength: part.length })
    padded.push(block)
    off += block.length
  }
  const bin = Buffer.concat(padded)

  const bounds = (a: Float32Array, n: number) => {
    const min = Array(n).fill(Infinity)
    const max = Array(n).fill(-Infinity)
    for (let i = 0; i < a.length; i += n) {
      for (let c = 0; c < n; c++) {
        if (a[i + c] < min[c]) min[c] = a[i + c]
        if (a[i + c] > max[c]) max[c] = a[i + c]
      }
    }
    return { min, max }
  }
  const pb = bounds(m.pos, 3)
  const count = m.pos.length / 3

  const json = {
    asset: { version: '2.0', generator: 'prepare-model.ts' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'shirt' }],
    meshes: [
      {
        name: 'shirt',
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
            indices: 3,
            material: 0,
            mode: 4,
          },
        ],
      },
    ],
    // The app builds its own material; this is just a valid placeholder.
    materials: [
      {
        name: 'kit',
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0,
          roughnessFactor: 0.7,
        },
      },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: 'VEC3', min: pb.min, max: pb.max },
      { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count, type: 'VEC2' },
      {
        bufferView: 3,
        componentType: short ? 5123 : 5125,
        count: idx.length,
        type: 'SCALAR',
      },
    ],
    bufferViews: views.map((v, i) => ({
      buffer: 0,
      byteOffset: v.byteOffset,
      byteLength: v.byteLength,
      // 34962 = ARRAY_BUFFER for attributes; indices use 34963.
      target: i === 3 ? 34963 : 34962,
    })),
    buffers: [{ byteLength: bin.length }],
  }

  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8')
  // The JSON chunk pads with spaces, the BIN chunk with zeroes.
  const jsonPad = Buffer.alloc(pad4(jsonBuf.length), 0x20)
  jsonBuf.copy(jsonPad)

  const total = 12 + 8 + jsonPad.length + 8 + bin.length
  const out = Buffer.alloc(total)
  out.write('glTF', 0, 'ascii')
  out.writeUInt32LE(2, 4)
  out.writeUInt32LE(total, 8)
  out.writeUInt32LE(jsonPad.length, 12)
  out.write('JSON', 16, 'ascii')
  jsonPad.copy(out, 20)
  const o = 20 + jsonPad.length
  out.writeUInt32LE(bin.length, o)
  out.write('BIN\0', o + 4, 'ascii')
  bin.copy(out, o + 8)

  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, out)
  return { bytes: out.length, gzip: gzipSync(out).length, short, tris: idx.length / 3 }
}

/**
 * Group vertices into connected components, which for this model are exactly its UV
 * islands — the panels the compositor draws into.
 */
function islands(m: Mesh) {
  const n = m.pos.length / 3
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i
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
  for (let f = 0; f < m.idx.length; f += 3) {
    union(m.idx[f], m.idx[f + 1])
    union(m.idx[f + 1], m.idx[f + 2])
  }
  const groups = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const r = find(i)
    let g = groups.get(r)
    if (!g) groups.set(r, (g = []))
    g.push(i)
  }
  // Stray islands of a few verts are modelling debris (interior seam scraps).
  return [...groups.values()].filter((g) => g.length > 50).sort((a, b) => b.length - a.length)
}

/** Measure an island in UV space and in world space. */
function measure(m: Mesh, group: number[]) {
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity
  let cx = 0, cy = 0, cz = 0
  for (const i of group) {
    const u = m.uv[i * 2], v = m.uv[i * 2 + 1]
    if (u < u0) u0 = u
    if (u > u1) u1 = u
    if (v < v0) v0 = v
    if (v > v1) v1 = v
    const x = m.pos[i * 3], y = m.pos[i * 3 + 1], z = m.pos[i * 3 + 2]
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
    if (z < z0) z0 = z
    if (z > z1) z1 = z
    cx += x; cy += y; cz += z
  }
  const n = group.length
  return {
    verts: n,
    uv: { u0, v0, u1, v1 },
    rect: [u0, v0, u1 - u0, v1 - v0] as [number, number, number, number],
    world: { x0, x1, y0, y1, z0, z1 },
    centroid: { x: cx / n, y: cy / n, z: cz / n },
  }
}

/**
 * Name each island by where it sits on the body: the two big panels are the torso
 * (front is the +Z one), the mid-size pair are sleeves (by X sign), and the small
 * island at the top is the collar.
 */
function classify(m: Mesh, groups: number[][]) {
  const measured = groups.map((g) => ({ group: g, ...measure(m, g) }))
  const named = new Map<string, (typeof measured)[number]>()

  const torso = measured.slice(0, 2).sort((a, b) => b.centroid.z - a.centroid.z)
  named.set('front', torso[0])
  named.set('back', torso[1])

  const rest = measured.slice(2)
  const sleeves = rest
    .filter((i) => Math.abs(i.centroid.x) > 0.1)
    .sort((a, b) => a.centroid.x - b.centroid.x)
  if (sleeves.length >= 2) {
    named.set('sleeveL', sleeves[0])
    named.set('sleeveR', sleeves[sleeves.length - 1])
  }
  const collar = rest
    .filter((i) => !sleeves.includes(i))
    .sort((a, b) => b.centroid.y - a.centroid.y)[0]
  if (collar) named.set('collar', collar)

  return named
}

const fixed = (n: number) => Number(n.toFixed(4))

async function main() {
  const glb = readGlb(readFileSync(SRC))
  const mesh = await decode(glb)
  const verts = mesh.pos.length / 3

  const written = writeGlb(mesh, OUT)
  console.log(`decoded ${verts} verts / ${written.tris} tris`)
  console.log(
    `wrote public/models/kit-shirt.glb — ${(written.bytes / 1024).toFixed(0)}KB ` +
      `(${(written.gzip / 1024).toFixed(0)}KB gzipped, ${written.short ? 'uint16' : 'uint32'} indices)`,
  )

  const named = classify(mesh, islands(mesh))
  const report: Record<string, unknown> = {}
  console.log('\nUV islands — these must match ATLAS in src/lib/kit/atlas.ts:')
  for (const [name, i] of named) {
    const [x, y, w, h] = i.rect
    console.log(
      `  ${name.padEnd(8)} [${fixed(x)}, ${fixed(y)}, ${fixed(w)}, ${fixed(h)}]  ` +
        `${String(i.verts).padStart(5)} verts`,
    )
    report[name] = {
      verts: i.verts,
      rect: i.rect.map(fixed),
      world: Object.fromEntries(Object.entries(i.world).map(([k, v]) => [k, fixed(v)])),
    }
  }
  writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n')
  console.log(`\nwrote assets/kit-shirt.panels.json`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
