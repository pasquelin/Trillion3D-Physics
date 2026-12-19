import { binaryTreeOf } from './binaryTree.ts'
import {
  LEAF_BIT,
  STATIC_NODE_WORDS,
  STATIC_STACK,
  STATIC_TRIANGLE_FLOATS,
} from './debrisLayout.ts'
import type { Triangles } from './staticTriangles.ts'

/** A static body as the GPU meets it: its triangles in its frame, its pose, its matter. */
export type StaticPiece = {
  triangles: Triangles
  position: ArrayLike<number>
  rotation: ArrayLike<number>
  friction: number
  restitution: number
}

/** The static world's words: its tree, the root first, its triangles in leaf order. */
export type StaticWords = {
  nodes: ArrayBuffer
  triangles: Float32Array<ArrayBuffer>
  nodeCount: number
  triangleCount: number
}

/** An edge whose two faces turn by less than this is inside a surface: Jolt's own five degrees
 *  (`MeshShapeSettings::mActiveEdgeCosThresholdAngle`). */
const FLAT_COS = Math.cos((5 * Math.PI) / 180)
/** Two faces back to back, as a sheet's two sides: a rim, and no fold (Jolt's `IsEdgeActive`). */
const BACK_COS = Math.cos((179 * Math.PI) / 180)

/** The world's corners of `piece`, nine floats a triangle. */
function worldCorners({ triangles, position, rotation: q }: StaticPiece) {
  const { positions, indices } = triangles,
    corners = new Float32Array(3 * indices.length)
  indices.forEach((vertex, k) => {
    const [x, y, z] = positions.subarray(3 * vertex, 3 * vertex + 3)
    // `v + w·t + q × t`, `t` being `2 q × v`.
    const tx = 2 * (q[1] * z - q[2] * y),
      ty = 2 * (q[2] * x - q[0] * z),
      tz = 2 * (q[0] * y - q[1] * x)
    corners[3 * k] = x + q[3] * tx + q[1] * tz - q[2] * ty + position[0]
    corners[3 * k + 1] = y + q[3] * ty + q[2] * tx - q[0] * tz + position[1]
    corners[3 * k + 2] = z + q[3] * tz + q[0] * ty - q[1] * tx + position[2]
  })
  return corners
}

/** The unit normals of the triangles `corners` holds, zero for one of no area. */
function normalsOf(corners: Float32Array) {
  const normals = new Float32Array(corners.length / 3)
  for (let t = 0; 9 * t < corners.length; t++) {
    const c = corners.subarray(9 * t, 9 * t + 9)
    const [ux, uy, uz] = [c[3] - c[0], c[4] - c[1], c[5] - c[2]],
      [vx, vy, vz] = [c[6] - c[0], c[7] - c[1], c[8] - c[2]]
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx],
      length = Math.hypot(n[0], n[1], n[2])
    if (length > 0) normals.set([n[0] / length, n[1] / length, n[2] / length], 3 * t)
  }
  return normals
}

/** The active edges of each triangle, a bit an edge: one no other triangle shares, or one its two
 *  faces turn outwards at by more than `FLAT_COS`. A body never catches on the others. */
function activeEdges(corners: Float32Array, normals: Float32Array) {
  const count = normals.length / 3,
    active = new Uint8Array(count).fill(7),
    open = new Map<string, number>()
  const key = (k: number) => `${corners[3 * k]},${corners[3 * k + 1]},${corners[3 * k + 2]}`
  for (let t = 0; t < count; t++)
    for (let e = 0; e < 3; e++) {
      const from = key(3 * t + e),
        to = key(3 * t + ((e + 1) % 3)),
        other = open.get(`${to}|${from}`)
      if (other === undefined) {
        open.set(`${from}|${to}`, 3 * t + e)
        continue
      }
      open.delete(`${to}|${from}`)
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

/** The corners, matter and active edges of every piece, its triangles of no area left out. */
function gather(pieces: readonly StaticPiece[]) {
  const kept: { corners: Float32Array; at: number; piece: StaticPiece; edges: number }[] = []
  for (const piece of pieces) {
    const corners = worldCorners(piece),
      normals = normalsOf(corners),
      edges = activeEdges(corners, normals)
    for (let t = 0; t < edges.length; t++)
      if (normals[3 * t] || normals[3 * t + 1] || normals[3 * t + 2])
        kept.push({ corners, at: 9 * t, piece, edges: edges[t] })
  }
  return kept
}

/** The words of `triangles`' tree, its triangles counted by leaf. */
function nodeWords(nodes: NonNullable<ReturnType<typeof binaryTreeOf>>['nodes']) {
  const bytes = new ArrayBuffer(4 * STATIC_NODE_WORDS * nodes.length),
    floats = new Float32Array(bytes),
    words = new Uint32Array(bytes),
    level = new Uint32Array(nodes.length)
  nodes.forEach(({ box, leaf, children }, k) => {
    const at = STATIC_NODE_WORDS * k
    floats.set(box.subarray(0, 3), at)
    floats.set(box.subarray(3, 6), at + 4)
    words[at + 3] = leaf ? leaf.first : children![0]
    words[at + 7] = leaf ? (LEAF_BIT | leaf.count) >>> 0 : children![1]
    // A walk holds one node a level above the one it is at.
    if (children) level[children[0]] = level[children[1]] = level[k] + 1
    if (level[k] + 1 >= STATIC_STACK)
      throw new RangeError(`The static world's tree is deeper than ${STATIC_STACK} levels.`)
  })
  return bytes
}

/** The words of a world of no triangle: a binding holds one node and one triangle at least. */
function emptyWorld(): StaticWords {
  const nodes = new ArrayBuffer(4 * STATIC_NODE_WORDS)
  new Float32Array(nodes).set([1e30, 1e30, 1e30, 0, -1e30, -1e30, -1e30])
  new Uint32Array(nodes)[7] = LEAF_BIT
  const triangles = new Float32Array(STATIC_TRIANGLE_FLOATS)
  return { nodes, triangles, nodeCount: 1, triangleCount: 0 }
}

/**
 * The static world the GPU step meets: every triangle of `pieces` in world space under one tree,
 * built when the static world changes, never in a step that leaves it. A world of no triangle is one
 * leaf that holds none, in a box nothing meets.
 */
export function staticWorldWords(pieces: readonly StaticPiece[]): StaticWords {
  const kept = gather(pieces),
    corners = new Float32Array(9 * kept.length)
  kept.forEach((t, k) => corners.set(t.corners.subarray(t.at, t.at + 9), 9 * k))
  const built = binaryTreeOf(
    corners,
    Uint32Array.from({ length: 3 * kept.length }, (_, k) => k),
  )
  if (!built) return emptyWorld()
  const triangles = new Float32Array(STATIC_TRIANGLE_FLOATS * kept.length)
  built.order.forEach((t, k) => {
    const { piece, edges } = kept[t],
      fourth = [piece.friction, piece.restitution, edges]
    for (let c = 0; c < 3; c++) {
      const at = STATIC_TRIANGLE_FLOATS * k + 4 * c
      triangles.set(corners.subarray(9 * t + 3 * c, 9 * t + 3 * c + 3), at)
      triangles[at + 3] = fourth[c]
    }
  })
  const nodes = nodeWords(built.nodes)
  return { nodes, triangles, nodeCount: built.nodes.length, triangleCount: kept.length }
}
