// The triangles static shapes are met by: closed, facing out, and for a round shape within the error
// it states of the true surface.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Shape } from '../../web/src/body.ts'
import { placed, roundError, staticTriangles, type Triangles } from './staticTriangles.ts'

const trianglesOf = (shape: Shape) => {
  const { positions, indices } = staticTriangles(shape) as Triangles
  const corner = (k: number) => Array.from(positions.subarray(3 * indices[k], 3 * indices[k] + 3))
  return Array.from({ length: indices.length / 3 }, (_, t) =>
    [0, 1, 2].map((k) => corner(3 * t + k)),
  )
}
const minus = (a: number[], b: number[]) => a.map((v, k) => v - b[k])
const dot = (a: number[], b: number[]) => a.reduce((sum, v, k) => sum + v * b[k], 0)
const cross = ([a, b, c]: number[], [x, y, z]: number[]) => [
  b * z - c * y,
  c * x - a * z,
  a * y - b * x,
]

/** The volume `triangles` bound, every edge met once each way: a closed surface that faces out. */
function volumeOf(triangles: number[][][]) {
  const edges = new Set(
    triangles.flatMap((t) =>
      t.map((p, k) => `${p.map((v) => v + 0)}|${t[(k + 1) % 3].map((v) => v + 0)}`),
    ),
  )
  assert.equal(edges.size, 3 * triangles.length)
  for (const edge of edges) assert.ok(edges.has(edge.split('|').reverse().join('|')), edge)
  return triangles.reduce((sum, [a, b, c]) => sum + dot(a, cross(b, c)) / 6, 0)
}

test('a round shape is met by closed triangles, within the error it states, however large', () => {
  for (const radius of [0.01, 0.3, 1, 5, 40, 1000])
    for (const [type, halfHeight] of [
      ['sphere', 0],
      ['capsule', 2 * radius],
      ['cylinder', radius / 2],
    ] as const) {
      const triangles = trianglesOf({ type, halfHeight, radius } as Shape),
        error = roundError(radius) * 1.001
      assert.ok(triangles.length < 11000, `${triangles.length} triangles for ${radius} m`)
      assert.ok(volumeOf(triangles) > 0)
      for (const t of triangles) {
        // The nearest a face comes to the axis, or to the centre of the ball it is of, is at its plane.
        const normal = cross(minus(t[1], t[0]), minus(t[2], t[0])),
          flat = type === 'cylinder' && Math.abs(normal[1]) > 1e-6 * Math.hypot(...normal)
        if (flat) {
          for (const [, y] of t) assert.ok(Math.abs(Math.abs(y) - halfHeight) < 1e-6 * radius)
          continue
        }
        const heights = t.map(([, y]) => y),
          middle = [
            0,
            Math.max(...heights) + Math.min(...heights) > 0 ? halfHeight : -halfHeight,
            0,
          ]
        const inner = Math.abs(dot(minus(t[0], middle), normal)) / Math.hypot(...normal)
        assert.ok(inner > radius - error, `${type} ${radius}: a face ${inner} from the middle`)
        for (const [x, y, z] of t) {
          const past = type === 'cylinder' ? 0 : Math.max(Math.abs(y) - halfHeight, 0)
          assert.ok(Math.hypot(x, past, z) < radius + error)
        }
      }
    }
})

test('a hull is met by its faces, the points inside it and on its faces left out', () => {
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [
    k & 1 ? 1 : -1,
    k & 2 ? 2 : -2,
    k & 4 ? 3 : -3,
  ])
  const points = [[0, 0, 0], [1, 0, 0], [0.5, -0.3, 0.2], ...corners, [0, 2, 1], [1, 2, 0]].flat()
  const volume = volumeOf(trianglesOf({ type: 'hull', points }))
  assert.ok(Math.abs(volume - 48) < 1e-5, `${volume}`)
  const ball = Array.from({ length: 200 }, (_, k) => {
    const y = 1 - (2 * k + 1) / 200,
      r = Math.sqrt(1 - y * y)
    return [r * Math.cos(2.4 * k), y, r * Math.sin(2.4 * k)]
  })
  const round = volumeOf(trianglesOf({ type: 'hull', points: ball.flat() }))
  assert.ok(round > 4 && round < (4 * Math.PI) / 3, `${round}`)
  assert.equal(
    staticTriangles({ type: 'hull', points: [0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1] }),
    'a static hull has no volume',
  )
})

test('a hull with flat faces of many points, turned any way, is met by that hull alone', () => {
  for (const sides of [6, 24, 48, 96])
    for (const degrees of [0, 18, 33, 71])
      for (const [radius, half] of [
        [1, 1],
        [0.05, 0.4],
        [20, 0.1],
      ]) {
        const [sin, cos] = [Math.sin, Math.cos].map((of) => of((degrees * Math.PI) / 180))
        const points = Array.from({ length: 2 * sides }, (_, k) => {
          const turn = (2 * Math.PI * k) / sides,
            [x, y, z] = [radius * Math.cos(turn), k < sides ? -half : half, radius * Math.sin(turn)],
            [across, up] = [x * cos - y * sin, x * sin + y * cos]
          return [across, up * cos - z * sin, up * sin + z * cos]
        })
        const triangles = trianglesOf({ type: 'hull', points: points.flat() }),
          volume = sides * radius ** 2 * Math.sin((2 * Math.PI) / sides) * half,
          what = `${sides} sides, ${degrees} degrees, ${radius} m`
        assert.equal(triangles.length, 4 * sides - 4, what)
        assert.ok(Math.abs(volumeOf(triangles) / volume - 1) < 1e-4, what)
      }
})

test('a bar with rounded edges, straight or turned, is met by a closed hull of its own volume', () => {
  let seed = 5
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let n = 0; n < 120; n++) {
    const [long, high, wide] = [1 + 19 * random(), 0.05 + 0.5 * random(), 0.05 + 0.5 * random()],
      radius = Math.min(high, wide) * (0.05 + 0.3 * random()),
      segments = 1 + (n % 6)
    // Its section: a quarter of a circle at each corner.
    const ring = [0, 1, 2, 3].flatMap((corner) =>
      Array.from({ length: segments + 1 }, (_, k) => {
        const turn = (Math.PI / 2) * (corner + k / segments),
          [x, y] = [corner % 3 ? -1 : 1, corner < 2 ? 1 : -1]
        return [
          x * (wide / 2 - radius) + radius * Math.cos(turn),
          y * (high / 2 - radius) + radius * Math.sin(turn),
        ]
      }),
    )
    const area = ring.reduce((sum, [x, y], k) => {
      const [X, Y] = ring[(k + 1) % ring.length]
      return sum + (x * Y - X * y) / 2
    }, 0)
    const turn = n % 2 ? [random(), random(), random(), random()] : [0, 0, 0, 1],
      length = Math.hypot(...turn)
    const points = placed(
      ring.flatMap(([x, y]) => [x, y, -long / 2, x, y, long / 2]),
      [0, 0, 0],
      turn.map((v) => v / length),
    )
    const volume = volumeOf(trianglesOf({ type: 'hull', points }))
    assert.ok(Math.abs(volume / (area * long) - 1) < 1e-4, `bar ${n}: ${volume}`)
  }
})

test('a compound is met by its parts, each where it stands', () => {
  const box: Shape = { type: 'box', halfExtents: [1, 2, 3] },
    quarter = [0, 0, Math.SQRT1_2, Math.SQRT1_2]
  const triangles = trianglesOf({
    type: 'compound',
    parts: [{ shape: box }, { shape: box, position: [10, 0, 0], rotation: quarter }],
  })
  assert.equal(triangles.length, 24)
  const x = triangles.slice(12).flatMap((t) => t.map(([x]) => x))
  assert.ok(Math.abs(Math.min(...x) - 8) < 1e-5 && Math.abs(Math.max(...x) - 12) < 1e-5)
})
