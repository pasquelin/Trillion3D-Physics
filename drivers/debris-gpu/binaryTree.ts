// The tree over the static world's triangles: a node is split at the cheapest of the cuts between
// `BINS` bins of its triangles' centres along each axis — each side's box surface times its triangle
// count —, one of no more than `LEAF_TRIANGLES` a leaf. Boxes and costs are 32-bit floats.

/** The bins a node's centres are dropped into along an axis. */
const BINS = 16
/** The most triangles a leaf holds. */
const LEAF_TRIANGLES = 3

/** A box as six floats, its low corner then its high corner. */
type Box = Float32Array

const f = Math.fround
function newBox() {
  return new Float32Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity])
}
const EMPTY = newBox()
/** `box` grown to hold the six floats `other` from word `at`. */
function extend(box: Box, other: Float32Array, at: number) {
  for (let a = 0; a < 3; a++) {
    if (other[at + a] < box[a]) box[a] = other[at + a]
    if (other[at + 3 + a] > box[3 + a]) box[3 + a] = other[at + 3 + a]
  }
}
/** The box surface of the box at word `at` of `boxes` (`half_area`): its sides at least zero, in `f32`. */
function halfArea(boxes: Float32Array, at = 0) {
  const x = f(Math.max(f(boxes[at + 3] - boxes[at]), 0)),
    y = f(Math.max(f(boxes[at + 4] - boxes[at + 1]), 0)),
    z = f(Math.max(f(boxes[at + 5] - boxes[at + 2]), 0))
  return f(f(f(x * y) + f(y * z)) + f(z * x))
}

/** The triangles' boxes (six floats each) and centres (three each). */
interface Items {
  readonly count: number
  readonly bounds: Float32Array
  readonly centres: Float32Array
}

/** The boxes and centres of the triangles `indices` name in `positions`; a range error for an index out of the vertices or a corner that is not a number. */
function itemsOf(positions: ArrayLike<number>, indices: ArrayLike<number>): Items {
  if (positions.length % 3 !== 0) throw new RangeError('static tree: the positions are not triples')
  if (indices.length % 3 !== 0) throw new RangeError('static tree: the indices are not triples')
  const vertices = positions.length / 3
  const count = indices.length / 3
  const bounds = new Float32Array(count * 6),
    centres = new Float32Array(count * 3)
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) {
      const index = indices[3 * t + k]
      if (!Number.isInteger(index) || index < 0 || index >= vertices)
        throw new RangeError(`static tree: triangle ${t} names the vertex ${index} of ${vertices}`)
    }
    for (let a = 0; a < 3; a++) {
      const c0 = f(positions[3 * indices[3 * t] + a]),
        c1 = f(positions[3 * indices[3 * t + 1] + a]),
        c2 = f(positions[3 * indices[3 * t + 2] + a])
      if (!Number.isFinite(c0 + c1 + c2))
        throw new RangeError(`static tree: triangle ${t} has a corner that is not a finite number`)
      const low = Math.min(c0, c1, c2),
        high = Math.max(c0, c1, c2)
      bounds[6 * t + a] = low
      bounds[6 * t + 3 + a] = high
      centres[3 * t + a] = f(f(low + high) * 0.5)
    }
  }
  return { count, bounds, centres }
}

/** The box of the items `order[from..to]`. */
function boundsOf(items: Items, order: Uint32Array, from: number, to: number) {
  const box = newBox()
  for (let k = from; k < to; k++) extend(box, items.bounds, 6 * order[k])
  return box
}

/** The bins of one cut, reused: how many items and the box of them, for each bin, for what lies past each bin, and for what lies before the cut. */
const binCount = new Int32Array(BINS),
  binBox = new Float32Array(BINS * 6),
  pastCount = new Int32Array(BINS),
  pastBox = new Float32Array(BINS * 6),
  before = new Float32Array(6)
/** The sides of the cheapest cut along each axis, reused: a node's cut reads them before the next node is cut. */
const axisSides = [new Float32Array(12), new Float32Array(12), new Float32Array(12)]
/** The sides of a node's halves, reused: read before the next node is halved. */
const halfSides = new Float32Array(12)
/** The box of a node's centres, reused: read before the next node's. */
const centreBox = new Float32Array(6)

interface Cut {
  axis: number
  origin: number
  scale: number
  bin: number
  cost: number
  /** The boxes of the two sides, twelve floats: its axis's of `axisSides`. */
  sides: Float32Array
}

/** The bin of the centre of item `id` along `axis`. */
function binOf(items: Items, id: number, axis: number, origin: number, scale: number) {
  const at = f(f(items.centres[3 * id + axis] - origin) * scale)
  return Math.min(Math.trunc(at > 0 ? at : 0), BINS - 1)
}

/** The box at word `to` of `out` is the box at `a` of `from` joined with the box at `b` of `other`, the empty one adding nothing. */
function merge(
  out: Float32Array,
  to: number,
  from: Float32Array,
  a: number,
  other: Float32Array,
  b: number,
) {
  for (let k = 0; k < 6; k++) out[to + k] = from[a + k]
  for (let k = 0; k < 3; k++) {
    if (other[b + k] < out[to + k]) out[to + k] = other[b + k]
    if (other[b + 3 + k] > out[to + 3 + k]) out[to + 3 + k] = other[b + 3 + k]
  }
}

/** The cheapest cut of the items `order[from..to]` along `axis` between its bins, none when the centres lie in one bin. */
function axisCut(
  items: Items,
  order: Uint32Array,
  from: number,
  to: number,
  axis: number,
  origin: number,
  scale: number,
) {
  binCount.fill(0)
  for (let b = 0; b < BINS; b++) binBox.set(EMPTY, 6 * b)
  for (let k = from; k < to; k++) {
    const id = order[k],
      bin = binOf(items, id, axis, origin, scale)
    binCount[bin]++
    for (let a = 0; a < 3; a++) {
      binBox[6 * bin + a] = Math.min(binBox[6 * bin + a], items.bounds[6 * id + a])
      binBox[6 * bin + 3 + a] = Math.max(binBox[6 * bin + 3 + a], items.bounds[6 * id + 3 + a])
    }
  }
  // What lies past each bin: the box of the bins after it and how many items they hold.
  pastCount[BINS - 1] = 0
  pastBox.set(EMPTY, 6 * (BINS - 1))
  for (let bin = BINS - 2; bin >= 0; bin--) {
    pastCount[bin] = pastCount[bin + 1] + binCount[bin + 1]
    merge(pastBox, 6 * bin, pastBox, 6 * (bin + 1), binBox, 6 * (bin + 1))
  }
  let count = 0
  before.set(EMPTY)
  const sides = axisSides[axis]
  let bestBin = -1,
    bestCost = 0
  for (let bin = 0; bin < BINS - 1; bin++) {
    count += binCount[bin]
    extend(before, binBox, 6 * bin)
    if (count === 0 || pastCount[bin] === 0) continue
    const cost = f(f(halfArea(before) * count) + f(halfArea(pastBox, 6 * bin) * pastCount[bin]))
    if (bestBin >= 0 && !(cost < bestCost)) continue
    sides.set(before)
    for (let k = 0; k < 6; k++) sides[6 + k] = pastBox[6 * bin + k]
    bestBin = bin
    bestCost = cost
  }
  return bestBin < 0 ? undefined : { axis, origin, scale, bin: bestBin, cost: bestCost, sides }
}

/** The box of the centres of the items `order[from..to]`, low corner then high: `centreBox`. */
function centresOf(items: Items, order: Uint32Array, from: number, to: number) {
  const box = centreBox
  box.set(EMPTY)
  for (let k = from; k < to; k++)
    for (let a = 0; a < 3; a++) {
      const c = items.centres[3 * order[k] + a]
      if (c < box[a]) box[a] = c
      if (c > box[3 + a]) box[3 + a] = c
    }
  return box
}

function cheapestCut(items: Items, order: Uint32Array, from: number, to: number) {
  const centres = centresOf(items, order, from, to)
  let best: Cut | undefined
  for (let axis = 0; axis < 3; axis++) {
    if (!(centres[3 + axis] > centres[axis])) continue
    const scale = f(BINS / f(centres[3 + axis] - centres[axis]))
    const cut = axisCut(items, order, from, to, axis, centres[axis], scale)
    if (cut && (!best || cut.cost < best.cost)) best = cut
  }
  return best
}

/** The ids reordered so that the items on the first side of `cut` come first, from `from` to `to`; the size of that side. */
function partition(items: Items, order: Uint32Array, from: number, to: number, cut: Cut) {
  let first = from
  for (let at = from; at < to; at++)
    if (binOf(items, order[at], cut.axis, cut.origin, cut.scale) <= cut.bin) {
      const taken = order[at]
      order[at] = order[first]
      order[first++] = taken
    }
  return first - from
}

/** The ids halved around the median centre along the axis the centres spread most on; the size of the first half and the boxes of the halves, twelve floats. */
function halved(items: Items, order: Uint32Array, from: number, to: number) {
  const centres = centresOf(items, order, from, to)
  let axis = 0
  for (let a = 1; a < 3; a++)
    if (f(centres[3 + a] - centres[a]) >= f(centres[3 + axis] - centres[axis])) axis = a
  const ids = order
    .slice(from, to)
    .sort((a, b) => items.centres[3 * a + axis] - items.centres[3 * b + axis] || a - b)
  order.set(ids, from)
  const middle = Math.floor(ids.length / 2)
  const sides = halfSides
  sides.set(boundsOf(items, order, from, from + middle))
  sides.set(boundsOf(items, order, from + middle, to), 6)
  return { size: middle, sides }
}

export interface BinaryTreeNode {
  box: Box
  /** The range of the order a leaf holds, or the two children of an inner node. */
  leaf?: { first: number; count: number }
  children?: [number, number]
}

/**
 * The binary tree over the triangles `indices` name in `positions`, every node split at its cheapest
 * cut, else in halves: its nodes, the root first, and the triangles in the order its leaves take
 * them. A `RangeError` for an index out of the vertices or a corner that is not a number; none for a
 * mesh with no triangle.
 */
export function binaryTreeOf(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
): { nodes: readonly BinaryTreeNode[]; order: Uint32Array } | undefined {
  const items = itemsOf(positions, indices)
  if (!items.count) return undefined
  const order = Uint32Array.from({ length: items.count }, (_, k) => k)
  const nodes: BinaryTreeNode[] = [{ box: boundsOf(items, order, 0, items.count) }]
  const pending = [{ at: 0, from: 0, to: items.count }]
  for (let job = pending.pop(); job; job = pending.pop()) {
    const { at, from, to } = job
    if (to - from <= LEAF_TRIANGLES) {
      nodes[at].leaf = { first: from, count: to - from }
      continue
    }
    const cut = cheapestCut(items, order, from, to)
    const split = cut
      ? { size: partition(items, order, from, to, cut), sides: cut.sides }
      : halved(items, order, from, to)
    const children: [number, number] = [nodes.length, nodes.length + 1]
    nodes.push({ box: split.sides.slice(0, 6) }, { box: split.sides.slice(6, 12) })
    nodes[at].children = children
    pending.push(
      { at: children[0], from, to: from + split.size },
      { at: children[1], from: from + split.size, to },
    )
  }
  return { nodes, order }
}
