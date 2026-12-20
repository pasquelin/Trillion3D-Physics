/** A face of the hull being built: its corners, counter-clockwise seen from outside, its plane, and
 *  how far from that plane a point of the hull may read though it is on it. */
type Face = { corners: [number, number, number]; normal: number[]; offset: number; skin: number }

/** What 32 bits round a coordinate by, of its size. */
const ROUNDED = 2 ** -24

const edgesOf = ({ corners: [p, q, r] }: Face): [number, number][] => [
  [p, q],
  [q, r],
  [r, p],
]

/**
 * The convex hull of `points`, three numbers a point, as triangles facing out: the hull of four
 * points, then each other point in turn joined to the rim of the faces it sees, which go. None for
 * points that bound no volume.
 */
export function hullTriangles(points: ArrayLike<number>) {
  const count = points.length / 3,
    at = (k: number) => [points[3 * k], points[3 * k + 1], points[3 * k + 2]]
  const minus = (a: number[], b: number[]) => a.map((v, k) => v - b[k]),
    dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross = ([a, b, c]: number[], [x, y, z]: number[]) => [
      b * z - c * y,
      c * x - a * z,
      a * y - b * x,
    ]
  /** The point `far` is the greatest of, and how great. */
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
    size = farthest((p) => Math.max(...p.map(Math.abs)))[1],
    /** Nearer than this to a face, a point is on it. */
    skin = 1e-6 * long,
    along = minus(at(b), a),
    [c, wide] = farthest((p) => Math.hypot(...cross(along, minus(p, a))) / long),
    up = cross(along, minus(at(c), a)),
    rise = (p: number[]) => dot(up, minus(p, a)) / Math.hypot(...up)
  if (!(long > 0) || !(wide > skin)) return undefined
  const [d, high] = farthest((p) => Math.abs(rise(p)))
  if (!(high > skin)) return undefined

  const faceOf = (...corners: [number, number, number]): Face | undefined => {
    const [p, q, r] = corners.map(at),
      n = cross(minus(q, p), minus(r, p)),
      length = Math.hypot(...n)
    if (!(length > 0)) return undefined
    const normal = n.map((v) => v / length)
    // The thinner the face, the more its corners' rounding tilts its plane across the hull.
    const longest = Math.max(...[minus(q, p), minus(r, p), minus(r, q)].map((v) => Math.hypot(...v)))
    const tilt = (4 * ROUNDED * size * long * longest) / length
    return { corners, normal, offset: dot(normal, p), skin: Math.max(skin, tilt) }
  }
  const [e, g] = rise(at(d)) > 0 ? [c, b] : [b, c]
  let faces = [faceOf(0, e, g), faceOf(0, g, d), faceOf(g, e, d), faceOf(e, 0, d)].filter(
    (face) => face !== undefined,
  )
  for (let k = 0; k < count; k++) {
    const above = ({ normal, offset, skin }: Face) => dot(normal, at(k)) - offset - skin
    // From the face most below it, through the edges of those it sees: one piece, so one rim.
    const first = faces.reduce((best, face) => (above(face) > above(best) ? face : best))
    if (!(above(first) > 0)) continue
    const seen = new Set([first]),
      rim: [number, number][] = []
    for (const face of seen)
      for (const [p, q] of edgesOf(face)) {
        const next = faces.find((one) => edgesOf(one).some(([s, t]) => s === q && t === p))
        if (next && (seen.has(next) || above(next) > 0)) seen.add(next)
        else rim.push([p, q])
      }
    faces = faces
      .filter((face) => !seen.has(face))
      .concat(rim.map(([p, q]) => faceOf(p, q, k)).filter((face) => face !== undefined))
  }
  return {
    positions: Float32Array.from(points),
    indices: Uint32Array.from(faces.flatMap(({ corners }) => corners)),
  }
}
