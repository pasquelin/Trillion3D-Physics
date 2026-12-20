// The triangles the module reads back from a cooked shape, on the real Jolt module.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CommandWriter } from '../src/jolt/commands.ts'
import { OP } from '../src/jolt/layout.ts'
import { DEFAULT_BUDGET, openJolt } from '../src/jolt/module.ts'

const HANDLE = 7
const BOX = 1
const ROTATED_TRANSLATED = 9
/** The bytes of a box as Jolt's binary state (`Shape::SaveWithChildren`), the shape `id` of it. */
function boxState(halfExtents: readonly number[], id = 0) {
  const state = new DataView(new ArrayBuffer(45))
  state.setUint32(0, id, true)
  state.setUint8(4, BOX) // then no user data
  for (const [k, value] of [1000, ...halfExtents, 0].entries()) state.setFloat32(13 + 4 * k, value, true)
  state.setUint32(37, 1, true) // no child, then one material: the default
  state.setUint32(41, 0xffffffff, true)
  return new Uint8Array(state.buffer)
}
/** The bytes of a box at `position`, turned by `rotation`. */
function movedBoxState(halfExtents: readonly number[], position: readonly number[], rotation: readonly number[]) {
  const head = new DataView(new ArrayBuffer(45)),
    child = boxState(halfExtents, 1)
  head.setUint8(4, ROTATED_TRANSLATED)
  for (const [k, value] of [...position, ...rotation].entries()) head.setFloat32(13 + 4 * k, value, true)
  head.setUint32(41, 1, true) // one child
  // Then the child, and no material.
  const bytes = new Uint8Array(45 + child.length + 4)
  bytes.set(new Uint8Array(head.buffer))
  bytes.set(child, 45)
  return bytes
}
/** The command that restores `state` under `HANDLE`. */
function restored(state: Uint8Array) {
  const commands = new CommandWriter()
  commands.put([OP.restore, HANDLE, state.length], [], state)
  return commands.take()
}
const cookedBox = (halfExtents: readonly number[]) => restored(boxState(halfExtents))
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

test('a moved and turned box gives its triangles where it stands', async () => {
  const jolt = await open()
  // A quarter turn about the vertical axis: the box's x and z sides change places.
  jolt.step(restored(movedBoxState([1, 2, 3], [10, 20, 30], [0, Math.SQRT1_2, 0, Math.SQRT1_2])), 0)
  const corners = jolt.shapeTriangles(HANDLE)
  assert.equal(corners.length, 12 * 9)
  const centre = [10, 20, 30],
    half = [3, 2, 1]
  corners.forEach((value, k) =>
    assert.ok(Math.abs(Math.abs(value - centre[k % 3]) - half[k % 3]) < 1e-4, `corner value ${k}: ${value}`),
  )
})

test('a handle never restored, or released, has no triangle', async () => {
  const jolt = await open()
  assert.equal(jolt.shapeTriangles(HANDLE).length, 0)
  jolt.step(cookedBox([1, 1, 1]), 0)
  jolt.step(Uint32Array.of(OP.release, HANDLE), 0)
  assert.equal(jolt.shapeTriangles(HANDLE).length, 0)
})
