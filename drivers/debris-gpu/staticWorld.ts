import { binaryTreeOf, itemsOf, type BinaryTreeNode } from './binaryTree.ts'
import {
  LEAF_BIT,
  STATIC_BODY_WORDS,
  STATIC_NODE_WORDS,
  STATIC_TRIANGLE_FLOATS,
} from './debrisLayout.ts'
import { placed, type Triangles } from './staticTriangles.ts'

/** A static body as the GPU meets it: its triangles in its frame, its pose, its matter. */
export type StaticPiece = {
  triangles: Triangles
  position: ArrayLike<number>
  rotation: ArrayLike<number>
  friction: number
  restitution: number
}

/** A static body's words: its tree, the root first, its triangles in leaf order, from `centre`. */
export type StaticTree = {
  nodes: ArrayBuffer
  triangles: Float32Array<ArrayBuffer>
  /** The middle of its box in the world, and the box's half sizes, in doubles. */
  centre: number[]
  half: number[]
}

/** How many nodes and how many triangles the words of a tree hold. */
export const countsOf = ({ nodes, triangles }: Pick<StaticTree, 'nodes' | 'triangles'>) => ({
  nodes: nodes.byteLength / (4 * STATIC_NODE_WORDS),
  triangles: triangles.length / STATIC_TRIANGLE_FLOATS,
})

/** A static body as the world's tree holds it: its box, and where its words start in the buffers. */
export type PlacedTree = Pick<StaticTree, 'centre' | 'half'> & {
  firstNode: number
  firstTriangle: number
}

/** The words of the tree over the static bodies, and theirs in leaf order. */
export type WorldTree = { nodes: ArrayBuffer; bodies: ArrayBuffer }

/** An edge whose two faces turn by less than this is inside a surface: Jolt's own five degrees
 *  (`MeshShapeSettings::mActiveEdgeCosThresholdAngle`). */
const FLAT_COS = Math.cos((5 * Math.PI) / 180)
/** Two faces back to back, as a sheet's two sides: a rim, and no fold (Jolt's `IsEdgeActive`). */
const BACK_COS = Math.cos((179 * Math.PI) / 180)
/** A box no box meets. */
const NOWHERE = new Float32Array([1e30, 1e30, 1e30, -1e30, -1e30, -1e30])

/** The corners of `piece`, nine floats a triangle, from the middle of their box. */
function cornersOf({ triangles: { positions, indices }, position, rotation }: StaticPiece) {
  const points = placed(positions, position, rotation),
    low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity]
  for (const index of indices)
    for (let a = 0; a < 3; a++) {
      low[a] = Math.min(low[a], points[3 * index + a])
      high[a] = Math.max(high[a], points[3 * index + a])
    }
  const centre = low.map((v, a) => (v + high[a]) / 2),
    half = low.map((v, a) => (high[a] - v) / 2)
  const corners = new Float32Array(3 * indices.length)
  for (let k = 0; k < corners.length; k++)
    corners[k] = points[3 * indices[Math.floor(k / 3)] + (k % 3)] - centre[k % 3]
  return { ...facesOf(corners), centre, half }
}

/** Twice the area under which 32 bits lose a triangle's normal, m², and the same over its two sides,
 *  the sine between them, under which they give its plane no sure one. */
const NO_AREA = 1e-12,
  NO_ANGLE = 1e-6

/** The triangles `all` holds but those of no area, which would make an edge shared with them one
 *  inside a surface; and their unit normals. */
function facesOf(all: Float32Array) {
  const corners = new Float32Array(all.length),
    normals = new Float32Array(all.length / 3)
  let count = 0
  for (let t = 0; 9 * t < all.length; t++) {
    const c = all.subarray(9 * t, 9 * t + 9)
    const [ux, uy, uz] = [c[3] - c[0], c[4] - c[1], c[5] - c[2]],
      [vx, vy, vz] = [c[6] - c[0], c[7] - c[1], c[8] - c[2]]
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx],
      length = Math.hypot(n[0], n[1], n[2])
    const sides = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz)
    if (!(length > NO_AREA && length > NO_ANGLE * sides)) continue
    corners.set(c, 9 * count)
    normals.set([n[0] / length, n[1] / length, n[2] / length], 3 * count++)
  }
  return { corners: corners.slice(0, 9 * count), normals: normals.slice(0, 3 * count) }
}

/** The number of each corner's place: two corners at the same place have the same one. */
function placeNumbers(corners: Float32Array) {
  const count = corners.length / 3,
    // Adding zero makes a negative zero the other one, which has the same place but not the same bits.
    values = corners.map((v) => v + 0),
    bits = new Uint32Array(values.buffer),
    numbers = new Uint32Array(count)
  let slots = 8
  while (slots < 2 * count) slots *= 2
  // A slot holds one more than the first corner found at its place, zero when it is free.
  const table = new Uint32Array(slots)
  for (let k = 0; k < count; k++) {
    const at = 3 * k
    let hash = Math.imul(bits[at], 0x9e3779b1) ^ Math.imul(bits[at + 1], 0x85ebca77)
    hash = Math.imul(hash ^ (hash >>> 15) ^ Math.imul(bits[at + 2], 0xc2b2ae3d), 0x27d4eb2f)
    let slot = (hash ^ (hash >>> 15)) & (slots - 1)
    for (; table[slot]; slot = (slot + 1) & (slots - 1)) {
      const first = 3 * (table[slot] - 1)
      if (bits[first] === bits[at] && bits[first + 1] === bits[at + 1] && bits[first + 2] === bits[at + 2])
        break
    }
    table[slot] ||= k + 1
    numbers[k] = table[slot] - 1
  }
  return numbers
}

/** The active edges of each triangle, a bit an edge: one no other triangle shares, or one its two
 *  faces turn outwards at by more than `FLAT_COS`. A body never catches on the others. */
function activeEdges(corners: Float32Array, normals: Float32Array) {
  const count = normals.length / 3,
    active = new Uint8Array(count).fill(7),
    places = placeNumbers(corners),
    // An edge's key, from its two ends: exact in a double, whatever the triangles a buffer holds.
    open = new Map<number, number>()
  for (let t = 0; t < count; t++)
    for (let e = 0; e < 3; e++) {
      const from = places[3 * t + e],
        to = places[3 * t + ((e + 1) % 3)],
        back = to * places.length + from,
        other = open.get(back)
      if (other === undefined) {
        open.set(from * places.length + to, 3 * t + e)
        continue
      }
      open.delete(back)
      const s = Math.floor(other / 3),
        far = 3 * (3 * s + (((other % 3) + 2) % 3)),
        on = 3 * (3 * t + e)
      let turn = 0,
        above = 0
      for (let a = 0; a < 3; a++) {
        turn += normals[3 * t + a] * normals[3 * s + a]
        above += normals[3 * t + a] * (corners[far + a] - corners[on + a])
      }
      // Concave, the neighbour rises above this face; or flat.
      if (turn < BACK_COS || (above < 0 && turn < FLAT_COS)) continue
      active[t] &= ~(1 << e)
      active[s] &= ~(1 << (other % 3))
    }
  return active
}

/** The words of a tree's nodes. */
function nodeWords(nodes: readonly BinaryTreeNode[]) {
  const bytes = new ArrayBuffer(4 * STATIC_NODE_WORDS * nodes.length),
    floats = new Float32Array(bytes),
    words = new Uint32Array(bytes)
  nodes.forEach(({ box, leaf, children }, k) => {
    const at = STATIC_NODE_WORDS * k
    floats.set(box.subarray(0, 3), at)
    floats.set(box.subarray(3, 6), at + 4)
    words[at + 3] = leaf ? leaf.first : children![0]
    words[at + 7] = leaf ? (LEAF_BIT | leaf.count) >>> 0 : children![1]
  })
  return bytes
}

/**
 * The words of one static body, its triangles of no area left out; none when it has no other. They say
 * nothing of where the body is, nor of the rest of the world: no change elsewhere writes them again.
 */
export function staticTree(piece: StaticPiece): StaticTree | undefined {
  const { corners, normals, centre, half } = cornersOf(piece),
    edges = activeEdges(corners, normals)
  const bounds = new Float32Array(6 * edges.length)
  for (let t = 0; t < edges.length; t++)
    for (let a = 0; a < 3; a++) {
      const values = [corners[9 * t + a], corners[9 * t + 3 + a], corners[9 * t + 6 + a]]
      bounds[6 * t + a] = Math.min(...values)
      bounds[6 * t + 3 + a] = Math.max(...values)
    }
  const built = binaryTreeOf(itemsOf(bounds))
  if (!built) return undefined
  const triangles = new Float32Array(STATIC_TRIANGLE_FLOATS * edges.length)
  built.order.forEach((t, k) => {
    const fourth = [piece.friction, piece.restitution, edges[t]]
    for (let c = 0; c < 3; c++) {
      const at = STATIC_TRIANGLE_FLOATS * k + 4 * c
      triangles.set(corners.subarray(9 * t + 3 * c, 9 * t + 3 * c + 3), at)
      triangles[at + 3] = fourth[c]
    }
  })
  return { nodes: nodeWords(built.nodes), triangles, centre, half }
}

/** The tree over `bodies`, their places from `origin`, built again as one comes or goes: it reads their boxes alone, no triangle.
 *  With no body, it is one leaf that holds none, in a box nothing meets. */
export function worldTree(bodies: readonly PlacedTree[], origin: readonly number[]): WorldTree {
  const bounds = new Float32Array(6 * bodies.length),
    // In doubles: the difference of two far places is as exact as they are.
    places = bodies.map(({ centre }) => centre.map((v, a) => v - origin[a]))
  bodies.forEach(({ half }, k) => {
    const centre = places[k]
    for (let a = 0; a < 3; a++) {
      // Wider than its body by more than 32 bits round at this place.
      const wide = half[a] + 1e-3 + 1e-6 * Math.abs(centre[a])
      bounds[6 * k + a] = centre[a] - wide
      bounds[6 * k + 3 + a] = centre[a] + wide
    }
  })
  const { nodes, order } = binaryTreeOf(itemsOf(bounds)) ?? {
    nodes: [{ box: NOWHERE, leaf: { first: 0, count: 0 } }],
    order: [],
  }
  const bytes = new ArrayBuffer(4 * STATIC_BODY_WORDS * Math.max(bodies.length, 1)),
    floats = new Float32Array(bytes),
    words = new Uint32Array(bytes)
  order.forEach((item: number, k: number) => {
    const { firstNode, firstTriangle } = bodies[item]
    floats.set(places[item], STATIC_BODY_WORDS * k)
    words.set([firstNode, firstTriangle], STATIC_BODY_WORDS * k + 3)
  })
  return { nodes: nodeWords(nodes), bodies: bytes }
}
