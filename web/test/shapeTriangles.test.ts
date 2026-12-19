// The triangles the module reads back from a cooked shape, on the real Jolt module.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { OP } from '../src/jolt/layout.ts'
import { DEFAULT_BUDGET, openJolt } from '../src/jolt/module.ts'

const HANDLE = 7
/** A box as Jolt's binary state (`Shape::SaveWithChildren`), under `HANDLE`. */
function cookedBox(halfExtents: readonly number[]) {
  const state = new DataView(new ArrayBuffer(48))
  state.setUint8(4, 1) // a box, after the shape's id of 0; then no user data
  for (const [k, value] of [1000, ...halfExtents, 0].entries()) state.setFloat32(13 + 4 * k, value, true)
  state.setUint32(37, 1, true) // no child, then one material: the default
  state.setUint32(41, 0xffffffff, true)
  const bytes = 45
  return Uint32Array.of(OP.restore, HANDLE, bytes, ...new Uint32Array(state.buffer))
}
const open = () =>
  openJolt(
    readFileSync(new URL('../build/joltPhysics.wasm', import.meta.url)),
    { ...DEFAULT_BUDGET, bodies: 16, memoryBytes: 64 << 20 },
    { step: 1 / 60, restitutionThreshold: 1, penetrationSlop: 0.02 },
  )

test('a cooked box gives its twelve triangles, facing out, on its faces', async () => {
  const jolt = await open()
  const halfExtents = [1, 2, 3]
  jolt.step(cookedBox(halfExtents), 0)
  const corners = jolt.shapeTriangles(HANDLE)
  assert.equal(corners.length, 12 * 9)
  corners.forEach((value, k) => assert.equal(Math.abs(value), halfExtents[k % 3]))
  let volume = 0
  for (let at = 0; at < corners.length; at += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = corners.subarray(at, at + 9)
    volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6
  }
  assert.ok(Math.abs(volume - 48) < 1e-3, `a volume of ${volume}, not 48`)
})

test('a handle never restored, or released, has no triangle', async () => {
  const jolt = await open()
  assert.equal(jolt.shapeTriangles(HANDLE).length, 0)
  jolt.step(cookedBox([1, 1, 1]), 0)
  jolt.step(Uint32Array.of(OP.release, HANDLE), 0)
  assert.equal(jolt.shapeTriangles(HANDLE).length, 0)
})
