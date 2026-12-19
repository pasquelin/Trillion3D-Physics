// What the GPU step is refused, each with its reason in words, and the static world it is given:
// every triangle once, under boxes that hold it, its inner edges told from its rims.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Shape } from '../../web/src/body.ts'
import { debrisRefusal } from './debrisGpu.ts'
import { LEAF_BIT, STATIC_NODE_WORDS, STATIC_TRIANGLE_FLOATS } from './debrisLayout.ts'
import { debrisShape } from './debrisRecord.ts'
import { staticTriangles, type Triangles } from './staticTriangles.ts'
import { staticWorldWords } from './staticWorld.ts'

const box = (x: number, y: number, z: number): Shape => ({ type: 'box', halfExtents: [x, y, z] })
const piece = (triangles: Triangles) => ({
  ...{ triangles, position: [0, 0, 0], rotation: [0, 0, 0, 1], friction: 0.5, restitution: 0 },
})

test('a static shape without exact triangles is refused by its name, never approximated', () => {
  const round: Shape[] = [
    { type: 'sphere', radius: 1 },
    { type: 'capsule', halfHeight: 1, radius: 1 },
  ]
  for (const shape of round)
    assert.equal(staticTriangles(shape), `a static ${shape.type} has no exact triangles`)
  assert.equal(typeof staticTriangles(box(1, 1, 1)), 'object')
})

test('the step has no contact for debris that are a mesh or a height field', () => {
  const mesh: Shape = { type: 'mesh', positions: [], indices: [] }
  const field: Shape = { type: 'heightField', samples: 2, scale: [1, 1, 1], heights: [0, 0, 0, 0] }
  assert.deepEqual([mesh, field].map(debrisShape), [undefined, undefined])
  assert.ok(debrisShape(box(1, 1, 1)))
})

test('a device too small for the bodies, the nodes or the triangles is refused, naming which', () => {
  const limits = {
    ...{ maxStorageBufferBindingSize: 4800, maxBufferSize: 1 << 20 },
    maxComputeWorkgroupsPerDimension: 65535,
  } as GPUSupportedLimits
  const refusal = (bodies: number, nodeCount: number, triangleCount: number) =>
    debrisRefusal({ limits }, bodies, { nodeCount, triangleCount })
  assert.equal(refusal(27, 100, 100), undefined)
  assert.match(refusal(50, 1, 1)!, /^the bodies take 8800 bytes, the device binds 4800$/)
  assert.match(refusal(1, 151, 1)!, /^the static nodes /)
  assert.match(refusal(1, 1, 101)!, /^the static triangles /)
})

test('every triangle is in one leaf, inside the box of each node above it', () => {
  const { nodes, triangles, triangleCount } = staticWorldWords(
    [0, 5, 10].map((x) => ({
      ...piece(staticTriangles(box(1, 2, 3)) as Triangles),
      position: [x, 0, 0],
    })),
  )
  const floats = new Float32Array(nodes),
    words = new Uint32Array(nodes),
    seen = new Uint8Array(triangleCount)
  const walk = (node: number, boxes: number[]) => {
    const at = node * STATIC_NODE_WORDS,
      held = [...boxes, at],
      b = words[at + 7]
    if (!(b & LEAF_BIT)) return [words[at + 3], b].forEach((child) => walk(child, held))
    for (let t = words[at + 3]; t < words[at + 3] + (b & 0x7fffffff); t++) {
      seen[t]++
      for (let c = 0; c < 3; c++)
        for (let a = 0; a < 3; a++) {
          const value = triangles[t * STATIC_TRIANGLE_FLOATS + 4 * c + a]
          for (const box of held)
            assert.ok(value >= floats[box + a] && value <= floats[box + 4 + a])
        }
    }
  }
  walk(0, [])
  assert.equal(triangleCount, 36)
  assert.deepEqual([...seen], new Array(36).fill(1))
})

test("a box's twelve rims are active on both their faces, its six diagonals on none", () => {
  const { triangles, triangleCount } = staticWorldWords([
    piece(staticTriangles(box(1, 1, 1)) as Triangles),
  ])
  for (let t = 0; t < triangleCount; t++) {
    const edges = triangles[t * STATIC_TRIANGLE_FLOATS + 11]
    assert.equal([1, 2, 4].filter((bit) => edges & bit).length, 2)
  }
})

test('the rim of a sheet drawn on its two sides is active, as a rim and not as a flat fold', () => {
  const positions = new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0])
  const { triangles } = staticWorldWords([
    piece({ positions, indices: new Uint32Array([0, 1, 2, 0, 2, 1]) }),
  ])
  for (const t of [0, 1]) assert.equal(triangles[t * STATIC_TRIANGLE_FLOATS + 11], 7)
})
