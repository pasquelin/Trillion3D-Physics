import type { Part, Shape } from '../../web/src/body.ts'
import { hullTriangles } from './hullTriangles.ts'

/** A static shape's triangles in its body's frame, each facing out of the matter. */
export type Triangles = { positions: Float32Array; indices: Uint32Array }

/** A box's corners are numbered by their signs, x the lowest bit. */
const BOX_FACES = [
  [0, 4, 6, 2],
  [1, 3, 7, 5],
  [0, 1, 5, 4],
  [2, 6, 7, 3],
  [0, 2, 3, 1],
  [4, 5, 7, 6],
]

function boxTriangles(half: ArrayLike<number>): Triangles {
  const [x, y, z] = Array.from(half)
  const positions = new Float32Array(24)
  for (let k = 0; k < 8; k++) positions.set([k & 1 ? x : -x, k & 2 ? y : -y, k & 4 ? z : -z], 3 * k)
  const indices = new Uint32Array(36)
  BOX_FACES.forEach(([a, b, c, d], f) => indices.set([a, b, c, a, c, d], 6 * f))
  return { positions, indices }
}

/** A height field's quads, each split as Jolt's `HeightFieldShape` splits it, the holes left out. */
function fieldTriangles(shape: Extract<Shape, { type: 'heightField' }>): Triangles {
  const { samples: count, heights, holes } = shape,
    [sx, sy, sz] = Array.from(shape.scale)
  const positions = new Float32Array(3 * count * count)
  for (let z = 0; z < count; z++)
    for (let x = 0; x < count; x++)
      positions.set([x * sx, heights[z * count + x] * sy, z * sz], 3 * (z * count + x))
  const indices = new Uint32Array(6 * (count - 1) ** 2)
  let n = 0
  for (let z = 0; z < count - 1; z++)
    for (let x = 0; x < count - 1; x++) {
      if (holes?.[z * (count - 1) + x]) continue
      const a = z * count + x,
        c = a + count + 1
      for (const k of [a, a + count, c, a, c, a + 1]) indices[n++] = k
    }
  return { positions, indices: indices.slice(0, n) }
}

/** The most a round shape's triangles stand off its true surface, metres, in or out: 5 mm, as deep as
 *  a body may sink in any contact. It is never over a twentieth of the radius, for a pebble to stay
 *  round, nor under a thousandth, for a dome to stay within ten thousand triangles. */
export const roundError = (radius: number) => Math.min(Math.max(0.005, radius / 1000), radius / 20)

/**
 * The surface `profile` sweeps about y: its points, a height and a distance from the axis each, from
 * the lowest to the highest, in `turns` places. A point on the axis is one corner, not a ring.
 */
function revolved(profile: readonly (readonly [number, number])[], turns: number): Triangles {
  const positions = profile.flatMap(([y, r]) =>
    Array.from({ length: turns }, (_, k) => {
      const angle = (2 * Math.PI * k) / turns
      return [r * Math.cos(angle), y, r * Math.sin(angle)]
    }).flat(),
  )
  const indices: number[] = []
  for (let ring = 1; ring < profile.length; ring++)
    for (let k = 0; k < turns; k++) {
      const next = (k + 1) % turns,
        [a, b] = [(ring - 1) * turns + k, (ring - 1) * turns + next]
      if (profile[ring - 1][1]) indices.push(a, a + turns, b)
      if (profile[ring][1]) indices.push(b, a + turns, b + turns)
    }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}

/**
 * A sphere (`halfHeight` 0), a capsule or a cylinder. A patch of `angle` a side on a sphere of radius
 * `R` is at least `R cos²(angle / 2)` from the centre. `R` is the radius and the error: the sides are
 * as many as keep that distance over the radius less the error.
 */
function roundTriangles(halfHeight: number, radius: number, flat = false): Triangles {
  const error = roundError(radius),
    outer = radius + error,
    quarter = Math.ceil(Math.PI / (4 * Math.asin(Math.sqrt((2 * error) / outer))))
  const arc = Array.from({ length: quarter }, (_, k) => {
    const angle = (Math.PI * k) / (2 * quarter)
    return [outer * Math.sin(angle), outer * Math.cos(angle)] as const
  })
  const cap = flat ? ([[0, outer]] as const) : arc,
    top = [...cap, [flat ? 0 : outer, 0] as const].map(([y, r]) => [y + halfHeight, r] as const)
  const bottom = top.map(([y, r]) => [-y, r] as const).reverse()
  return revolved([...bottom, ...(halfHeight ? top : top.slice(1))], 4 * quarter)
}

/** `points`, three numbers each, turned by `rotation` then moved by `position`, in doubles. */
export function placed(
  points: ArrayLike<number>,
  position: ArrayLike<number>,
  q: ArrayLike<number>,
) {
  const out = new Float64Array(points.length)
  for (let k = 0; k < points.length; k += 3) {
    const [x, y, z] = [points[k], points[k + 1], points[k + 2]]
    // `v + w·t + q × t`, `t` being `2 q × v`.
    const tx = 2 * (q[1] * z - q[2] * y),
      ty = 2 * (q[2] * x - q[0] * z),
      tz = 2 * (q[0] * y - q[1] * x)
    out[k] = x + q[3] * tx + q[1] * tz - q[2] * ty + position[0]
    out[k + 1] = y + q[3] * ty + q[2] * tx - q[0] * tz + position[1]
    out[k + 2] = z + q[3] * tz + q[0] * ty - q[1] * tx + position[2]
  }
  return out
}

/** The triangles of every part, each where it stands in the body's frame. */
function compoundTriangles(parts: readonly Part[]): Triangles | string {
  const positions: number[] = [],
    indices: number[] = []
  for (const { shape, position = [0, 0, 0], rotation = [0, 0, 0, 1] } of parts) {
    const own = staticTriangles(shape)
    if (typeof own === 'string') return own
    const first = positions.length / 3
    for (const index of own.indices) indices.push(first + index)
    for (const value of placed(own.positions, position, rotation)) positions.push(value)
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}

/**
 * The triangles the GPU meets static `shape` by: exactly its surface, or within `roundError` of it
 * where it is round; or, as text, why it has none. The driver then holds no debris, with that reason.
 */
export function staticTriangles(shape: Shape): Triangles | string {
  switch (shape.type) {
    case 'box':
      return boxTriangles(shape.halfExtents)
    case 'sphere':
      return roundTriangles(0, shape.radius)
    case 'capsule':
      return roundTriangles(shape.halfHeight, shape.radius)
    case 'cylinder':
      return roundTriangles(shape.halfHeight, shape.radius, true)
    case 'hull':
      return hullTriangles(shape.points) ?? 'a static hull has no volume'
    case 'compound':
      return compoundTriangles(shape.parts)
    case 'heightField':
      return fieldTriangles(shape)
    case 'mesh':
      return { positions: shape.positions as Float32Array, indices: shape.indices as Uint32Array }
    default:
      return `a static ${(shape as { type: string }).type} has no triangles`
  }
}
