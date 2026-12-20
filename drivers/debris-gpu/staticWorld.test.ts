// What the GPU step is refused, each with its reason in words, and the static world it is given:
// every triangle once, under boxes that hold it, its inner edges told from its rims.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Shape } from '../../web/src/body.ts'
import { debrisRefusal } from './debrisGpu.ts'
import { binaryTreeOf, itemsOf, MOST_DEPTH } from './binaryTree.ts'
import {
  LEAF_BIT,
  STATIC_BODY_WORDS,
  STATIC_NODE_WORDS,
  STATIC_TRIANGLE_FLOATS,
} from './debrisLayout.ts'
import { debrisShape } from './debrisRecord.ts'
import { staticTriangles, type Triangles } from './staticTriangles.ts'
import { createRanges } from './ranges.ts'
import { staticTree, worldTree } from './staticWorld.ts'

const box = (x: number, y: number, z: number): Shape => ({ type: 'box', halfExtents: [x, y, z] })
const piece = (triangles: Triangles) => ({
  ...{ triangles, position: [0, 0, 0], rotation: [0, 0, 0, 1], friction: 0.5, restitution: 0 },
})

test('the step has no contact for debris that are a mesh or a height field', () => {
  const mesh: Shape = { type: 'mesh', positions: [], indices: [] }
  const field: Shape = { type: 'heightField', samples: 2, scale: [1, 1, 1], heights: [0, 0, 0, 0] }
  assert.deepEqual([mesh, field].map(debrisShape), [undefined, undefined])
  assert.ok(debrisShape(box(1, 1, 1)))
})

test('a device too small for the bodies is refused', () => {
  const limits = {
    ...{ maxStorageBufferBindingSize: 4800, maxBufferSize: 1 << 20 },
    maxComputeWorkgroupsPerDimension: 65535,
  } as GPUSupportedLimits
  assert.equal(debrisRefusal({ limits }, 27), undefined)
  assert.match(
    debrisRefusal({ limits }, 50)!,
    /^the bodies take 8800 bytes, the device binds 4800$/,
  )
})

/** The items each leaf of `nodes` holds, with the boxes of every node over it. */
function leavesOf(nodes: ArrayBuffer) {
  const words = new Uint32Array(nodes),
    floats = new Float32Array(nodes),
    out: { item: number; boxes: Float32Array[] }[] = []
  const walk = (node: number, above: Float32Array[]) => {
    const at = node * STATIC_NODE_WORDS,
      boxes = [...above, floats.subarray(at, at + 7)],
      [a, b] = [words[at + 3], words[at + 7]]
    assert.ok(above.length <= MOST_DEPTH)
    if (!(b & LEAF_BIT)) for (const child of [a, b]) walk(child, boxes)
    else for (let k = 0; k < (b & 0x7fffffff); k++) out.push({ item: a + k, boxes })
  }
  walk(0, [])
  return out
}
const holds = (box: Float32Array, p: ArrayLike<number>) =>
  [0, 1, 2].every((a) => p[a] >= box[a] && p[a] <= box[4 + a])

test('every triangle is in one leaf, inside the box of each node above it', () => {
  const { nodes, triangles } = staticTree(
    piece(staticTriangles({ type: 'sphere', radius: 2 }) as Triangles),
  )!
  const leaves = leavesOf(nodes),
    count = triangles.length / STATIC_TRIANGLE_FLOATS
  assert.deepEqual(
    leaves.map(({ item }) => item).sort((a, b) => a - b),
    Array.from({ length: count }, (_, k) => k),
  )
  for (const { item, boxes } of leaves)
    for (const c of [0, 4, 8])
      for (const box of boxes)
        assert.ok(holds(box, triangles.subarray(item * STATIC_TRIANGLE_FLOATS + c)))
})

test('every static body is in one leaf of the world, its box inside those above it', () => {
  const placed = Array.from({ length: 50 }, (_, k) => ({
    ...{ centre: [(k % 7) * 3, 0, 10 ** (k / 10)], half: [1, 2, 3] },
    ...{ firstNode: 10 * k, firstTriangle: 12 * k },
  }))
  const { nodes, bodies } = worldTree(placed, [0, 0, 0]),
    words = new Uint32Array(bodies)
  const seen = leavesOf(nodes).map(({ item, boxes }) => {
    const body = placed[words[STATIC_BODY_WORDS * item + 3] / 10]
    assert.equal(words[STATIC_BODY_WORDS * item + 4], body.firstTriangle)
    for (const box of boxes)
      for (const side of [-1, 1])
        assert.ok(
          holds(
            box,
            body.centre.map((v, a) => v + side * body.half[a]),
          ),
        )
    return body.firstNode / 10
  })
  assert.deepEqual(
    seen.sort((a, b) => a - b),
    Array.from(placed.keys()),
  )
})

test('a tree of items each far past the last is no deeper than a walk holds', () => {
  const bounds = Float32Array.from({ length: 6 * 120 }, (_, k) => 2 ** (Math.floor(k / 6) - 60))
  const { nodes } = binaryTreeOf(itemsOf(bounds))!
  const depth = (k: number): number => 1 + Math.max(0, ...(nodes[k].children ?? []).map(depth))
  assert.ok(depth(0) - 1 <= MOST_DEPTH, `${depth(0)}`)
})

test("a box's twelve rims are active on both their faces, its six diagonals on none", () => {
  const { triangles } = staticTree(piece(staticTriangles(box(1, 1, 1)) as Triangles))!
  assert.equal(triangles.length, 12 * STATIC_TRIANGLE_FLOATS)
  for (let t = 0; t < 12; t++) {
    const edges = triangles[t * STATIC_TRIANGLE_FLOATS + 11]
    assert.equal([1, 2, 4].filter((bit) => edges & bit).length, 2)
  }
})

test('the rim of a sheet drawn on its two sides is active, as a rim and not as a flat fold', () => {
  const positions = new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0])
  const { triangles } = staticTree(
    piece({ positions, indices: new Uint32Array([0, 1, 2, 0, 2, 1]) }),
  )!
  for (const t of [0, 1]) assert.equal(triangles[t * STATIC_TRIANGLE_FLOATS + 11], 7)
})

test('a triangle too thin for 32 bits is none, and leaves the edge it shared a rim', () => {
  // Beside the one true triangle, one whose corners are all but in line along its side.
  const positions = new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1e-9, 0.5])
  const { triangles } = staticTree(
    piece({ positions, indices: new Uint32Array([0, 1, 2, 1, 0, 3]) }),
  )!
  assert.equal(triangles.length, STATIC_TRIANGLE_FLOATS)
  assert.equal(triangles[11], 7)
})

test('a run given back is taken again, joined with the holes it touches', () => {
  const ranges = createRanges()
  assert.deepEqual([4, 2, 3, 1].map(ranges.take), [0, 4, 6, 9])
  ranges.give(0, 4)
  ranges.give(6, 3)
  ranges.give(4, 2)
  assert.deepEqual([ranges.take(9), ranges.end()], [0, 10])
  ranges.give(0, 9)
  ranges.give(9, 1)
  assert.equal(ranges.end(), 0)
})
