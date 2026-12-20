/** A face of the hull being built: its corners, counter-clockwise seen from outside, its `normal`, not
 *  of unit length, and `unsure`, the most rounding may change a point's `dot` with that normal. */
type Face = { corners: [number, number, number]; normal: number[]; unsure: number }

type Edge = [number, number]
const edgesOf = ({ corners: [p, q, r] }: Face): Edge[] => [
  [p, q],
  [q, r],
  [r, p],
]

const minus = (a: number[], b: number[]) => a.map((v, k) => v - b[k])
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = ([a, b, c]: number[], [x, y, z]: number[]) => [
  b * z - c * y,
  c * x - a * z,
  a * y - b * x,
]
const sum = (a: number[]) => Math.abs(a[0]) + Math.abs(a[1]) + Math.abs(a[2])

/** Whether point `k` is above the face of corners `p`, `q` and `r`, on its outer side, with no
 *  rounding: every float of 32 bits is a whole number of 2 ** -149. */
function exactlyAbove(points: Float32Array, [p, q, r]: Face['corners'], k: number) {
  const whole = (b: number, a: number) => BigInt(points[3 * b + a] * 2 ** 149),
    from = (b: number) => [0, 1, 2].map((a) => whole(b, a) - whole(p, a))
  const [[a, b, c], [x, y, z], [l, m, n]] = [q, r, k].map(from)
  return (b * z - c * y) * l + (c * x - a * z) * m + (a * y - b * x) * n > 0n
}

/** The numbers of four points that bound a volume, the last above the face of the first three; none
 *  where all are within a millionth of their extent of one plane. */
function firstFour(count: number, at: (k: number) => number[]) {
  const farthest = (far: (p: number[]) => number) => {
    let best = 0,
      most = -Infinity
    for (let k = 0; k < count; k++) {
      const value = far(at(k))
      if (value > most) [best, most] = [k, value]
    }
    return [best, most]
  }
  const a = at(0),
    [b, long] = farthest((p) => Math.hypot(...minus(p, a))),
    skin = 1e-6 * long,
    along = minus(at(b), a),
    [c, wide] = farthest((p) => Math.hypot(...cross(along, minus(p, a))) / long)
  if (!(long > 0) || !(wide > skin)) return undefined
  const up = cross(along, minus(at(c), a)),
    rise = (p: number[]) => dot(up, minus(p, a)) / Math.hypot(...up),
    [d, high] = farthest((p) => Math.abs(rise(p)))
  if (!(high > skin)) return undefined
  return rise(at(d)) > 0 ? [0, b, c, d] : [0, c, b, d]
}

/** The numbers of the points, the farthest from their middle first: a corner of a flat face comes ahead
 *  of the points inside it, which then make no triangle. */
function farthestFirst(count: number, at: (k: number) => number[]) {
  const middle = [0, 0, 0]
  for (let k = 0; k < count; k++) at(k).forEach((v, a) => (middle[a] += v / count))
  const far = Float64Array.from({ length: count }, (_, k) => Math.hypot(...minus(at(k), middle)))
  return Uint32Array.from(far.keys()).sort((a, b) => far[b] - far[a])
}

/**
 * The convex hull of `points`, three numbers a point, as triangles facing out: the hull of four
 * points, then each other point, the outermost first, joined to the rim of the faces it is above, which go. Where
 * doubles cannot tell the side a point is on, whole numbers do: the faces it is above are then one
 * piece with one rim, however many points a flat face has. None for points that bound no volume.
 */
export function hullTriangles(points: ArrayLike<number>) {
  const positions = Float32Array.from(points),
    count = positions.length / 3,
    at = (k: number) => [positions[3 * k], positions[3 * k + 1], positions[3 * k + 2]],
    start = firstFour(count, at)
  if (!start) return undefined

  const faces = new Set<Face>(),
    /** The face on the left of each edge, by the edge's two ends. */
    beside = new Map<number, Face>(),
    key = (p: number, q: number) => p * count + q,
    extent = 2 * positions.reduce((most, v) => Math.max(most, Math.abs(v)), 0)
  function join(...corners: Face['corners']) {
    const [p, q, r] = corners.map(at),
      [u, v] = [minus(q, p), minus(r, p)]
    // The bound of Shewchuk's `orient3d`, its terms each at the most they can be.
    const face = { corners, normal: cross(u, v), unsure: 1e-15 * sum(u) * sum(v) * extent }
    faces.add(face)
    for (const [from, to] of edgesOf(face)) beside.set(key(from, to), face)
  }
  const [a, b, c, d] = start
  join(a, c, b)
  join(a, b, d)
  join(b, c, d)
  join(c, a, d)

  for (const k of farthestFirst(count, at)) {
    if (start.includes(k)) continue
    const [x, y, z] = at(k)
    const above = ({ corners, normal, unsure }: Face) => {
      const from = 3 * corners[0],
        height =
          normal[0] * (x - positions[from]) +
          normal[1] * (y - positions[from + 1]) +
          normal[2] * (z - positions[from + 2])
      return Math.abs(height) > unsure ? height > 0 : exactlyAbove(positions, corners, k)
    }
    const seen = new Set<Face>(),
      rim: Edge[] = []
    for (const face of faces)
      if (above(face)) {
        seen.add(face)
        break
      }
    for (const face of seen)
      for (const [p, q] of edgesOf(face)) {
        const next = beside.get(key(q, p))!
        if (seen.has(next) || above(next)) seen.add(next)
        else rim.push([p, q])
      }
    for (const face of seen) faces.delete(face)
    for (const [p, q] of rim) join(p, q, k)
  }
  return { positions, indices: Uint32Array.from([...faces].flatMap(({ corners }) => corners)) }
}
