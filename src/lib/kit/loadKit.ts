/**
 * Kit mesh loading.
 *
 * The shirt is a real garment model (`public/models/kit-shirt.glb`, produced by
 * `npm run prepare:model`) rather than geometry generated in code. The earlier
 * procedural mesh — an ellipse swept vertically — held the right UVs but looked like a
 * tube, because a swept cross-section has no shoulder seam, no collar and no folds.
 *
 * The model arrives already unwrapped into five UV islands that line up with our panel
 * list, so `ATLAS` points straight at them and nothing downstream changes: a sponsor
 * zone is still a pixel rect, and hit-testing is still a UV lookup.
 *
 * One mesh serves both kit variants. Outfield and keeper differ only in the texture
 * drawn for them, so there is nothing variant-specific in the geometry.
 */

import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export const KIT_MODEL_URL = '/models/kit-shirt.glb'

/**
 * The model is 0.613 world units tall (y -0.352 to 0.261). The viewer's camera sits at
 * z = 2.6 with a 38° fov, so it sees 2 * 2.6 * tan(19°) = 1.79 units of height at the
 * origin. Scaling by 2.25 makes the shirt 1.38 units — about 77% of the frame, which
 * leaves room for the collar and hem instead of cropping them.
 */
export const KIT_SCALE = 2.25

/** Half the scaled height, so the viewer can sit its contact shadow at the hem. */
export const KIT_HALF_HEIGHT = 0.69

let pending: Promise<THREE.BufferGeometry> | null = null

/** Load the shirt geometry, caching the request so a remount doesn't refetch. */
export function loadKitGeometry(): Promise<THREE.BufferGeometry> {
  if (!pending) {
    pending = new Promise<THREE.BufferGeometry>((resolve, reject) => {
      new GLTFLoader().load(
        KIT_MODEL_URL,
        (gltf) => {
          let found: THREE.BufferGeometry | null = null
          gltf.scene.traverse((child) => {
            if (!found && child instanceof THREE.Mesh) found = child.geometry
          })
          if (!found) {
            reject(new Error('kit model contains no mesh'))
            return
          }
          const geo = found as THREE.BufferGeometry
          // Centre horizontally and sit the hem near the origin, so the viewer's
          // camera target and contact shadow line up without per-model tweaking.
          geo.computeBoundingBox()
          const box = geo.boundingBox!
          const centre = box.getCenter(new THREE.Vector3())
          geo.translate(-centre.x, -centre.y, -centre.z)
          geo.computeBoundingSphere()
          resolve(geo)
        },
        undefined,
        // A failed load leaves the viewer empty rather than crashing the page; retry
        // is a remount, so clear the cached rejection.
        (err) => {
          pending = null
          reject(err instanceof Error ? err : new Error('failed to load kit model'))
        },
      )
    })
  }
  return pending
}
