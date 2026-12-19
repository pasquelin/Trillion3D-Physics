import type { Shape } from '../../web/src/body.ts'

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

/**
 * The triangles the GPU meets static `shape` by, exactly as Jolt does; or, as text, why it has
 * none: a round shape is no triangles, and one approximated would let debris sink in it or hover
 * over it. The driver then holds no debris, with that reason.
 */
export function staticTriangles(shape: Shape): Triangles | string {
  if (shape.type === 'box') return boxTriangles(shape.halfExtents)
  if (shape.type === 'heightField') return fieldTriangles(shape)
  if (shape.type === 'mesh')
    return { positions: shape.positions as Float32Array, indices: shape.indices as Uint32Array }
  return `a static ${shape.type} has no exact triangles`
}
