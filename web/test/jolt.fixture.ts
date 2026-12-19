import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createPhysics, type PhysicsOptions, type Shape } from '../src/index.ts'

// The real Jolt module (`npm run build`, or a module of the same word layout copied there).
const wasm = readFileSync(new URL('../build/joltPhysics.wasm', import.meta.url))
export const open = (options: PhysicsOptions = {}) =>
  createPhysics({ wasm, bodies: 1024, memoryBytes: 64 << 20, ...options })
export type World = Awaited<ReturnType<typeof open>>

export const box = (x: number, y: number, z: number): Shape => ({
  ...{ type: 'box', halfExtents: [x, y, z] },
})
export const sphere = (radius: number): Shape => ({ type: 'sphere', radius })
/** Still ground, its top at a height of 0. */
export const ground = (world: World) =>
  world.add({ motion: 'static', shape: box(20, 1, 20), position: [0, -1, 0] })
export const steps = (world: World, count: number) => {
  for (let k = 0; k < count; k++) world.step()
}
export const near = (actual: number, expected: number, by = 0.03) =>
  assert.ok(Math.abs(actual - expected) < by, `${actual}, not ${expected} within ${by}`)
export const nearAll = (actual: ArrayLike<number>, expected: readonly number[], by = 0.03) =>
  expected.forEach((value, k) => near(actual[k], value, by))
