/** A face of the hull being built: its corners, counter-clockwise seen from outside, and its plane. */
type Face = { corners: [number, number, number]; normal: number[]; offset: number }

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
    return { corners, normal, offset: dot(normal, p) }
  }
  const [e, g] = rise(at(d)) > 0 ? [c, b] : [b, c]
  let faces = [faceOf(0, e, g), faceOf(0, g, d), faceOf(g, e, d), faceOf(e, 0, d)].filter(
    (face) => face !== undefined,
  )
  for (let k = 0; k < count; k++) {
    const seen = faces.filter(({ normal, offset }) => dot(normal, at(k)) > offset + skin)
    if (!seen.length) continue
    const edges = seen.flatMap(({ corners: [p, q, r] }) => [
      [p, q],
      [q, r],
      [r, p],
    ])
    const rim = edges.filter(([p, q]) => !edges.some(([s, t]) => s === q && t === p))
    faces = faces
      .filter((face) => !seen.includes(face))
      .concat(rim.map(([p, q]) => faceOf(p, q, k)).filter((face) => face !== undefined))
  }
  return {
    positions: Float32Array.from(points),
    indices: Uint32Array.from(faces.flatMap(({ corners }) => corners)),
  }
}
