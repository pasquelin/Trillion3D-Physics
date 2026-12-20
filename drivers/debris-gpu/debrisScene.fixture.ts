// What the tests of the debris step build their scenes of: static pieces, and bodies to drop on them.
import assert from 'node:assert/strict'
import type { Shape } from '../../web/src/body.ts'
import type { DebrisStart } from './debrisRecord.ts'
import { staticTriangles, type Triangles } from './staticTriangles.ts'
import type { StaticPiece } from './staticWorld.ts'

export const UPRIGHT = [0, 0, 0, 1]
/** A turn of `degrees` about z. */
export const leaning = (degrees: number) => {
  const half = (degrees * Math.PI) / 360
  return [0, 0, Math.sin(half), Math.cos(half)]
}
export const piece = (shape: Shape, more: Partial<StaticPiece> = {}): StaticPiece => ({
  triangles: staticTriangles(shape) as Triangles,
  ...{ position: [0, 0, 0], rotation: UPRIGHT, friction: 0.7, restitution: 0.1 },
  ...more,
})
export const box = (halfExtents: number[]): Shape => ({ type: 'box', halfExtents })
export const ball = (radius: number): Shape => ({ type: 'sphere', radius })
export const capsule = (halfHeight: number, radius: number): Shape => ({
  ...{ type: 'capsule', halfHeight, radius },
})
/** A floor whose top is the plane y = 0. */
export const floor = (more: Partial<StaticPiece> = {}) =>
  piece(box([20, 1, 20]), { position: [0, -1, 0], ...more })
export const body = (more: Partial<DebrisStart> = {}): DebrisStart => ({
  ...{ shape: box([0.4, 0.4, 0.4]), position: [0.3, 3, 0.2] },
  ...{ rotation: leaning(25), friction: 0.5, restitution: 0.3, damping: [0.05, 0.05] },
  ...{ gravityScale: 1, maxAngularVelocity: 20 * Math.PI },
  ...{ linear: [0, 0, 0], angular: [0, 0, 0], asleep: false },
  ...more,
})
export const near = (a: number, b: number, by: number, what: string) =>
  assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b} within ${by}`)
