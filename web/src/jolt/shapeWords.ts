import type { Part, Primitive, Shape } from '../shape.ts'
import { HEIGHT_FIELD_HOLE, PART_WORDS, SHAPE } from './layout.ts'

/** The sizes of a shape its data alone describes. */
const NO_SIZE = [0, 0, 0]

/** A shape as ADD carries it: its kind, its three sizes, then its vertices and its data words. */
type ShapeWords = {
  kind: number
  size: ArrayLike<number>
  vertices?: ArrayLike<number>
  data?: ArrayLike<number>
}

/** What ADD, a compound's part and a query carry of a primitive: its kind and its three sizes. */
export function primitiveWords(shape: Primitive) {
  const kind = SHAPE[shape.type]
  if (shape.type === 'box') return { kind, size: shape.halfExtents }
  if (shape.type === 'sphere') return { kind, size: [shape.radius, 0, 0] }
  return { kind, size: [shape.halfHeight, shape.radius, 0] }
}

/** A compound's data words: each part's kind and sizes, then its place. */
function compoundWords(parts: readonly Part[]) {
  const data = new Uint32Array(PART_WORDS * parts.length),
    floats = new Float32Array(data.buffer)
  parts.forEach(({ shape, position = [0, 0, 0], rotation = [0, 0, 0, 1] }, k) => {
    const { kind, size } = primitiveWords(shape),
      at = PART_WORDS * k
    data[at] = kind
    floats.set(size, at + 1)
    floats.set(position, at + 4)
    floats.set(rotation, at + 7)
  })
  return { kind: SHAPE.compound, size: NO_SIZE, data }
}

/** A height field's data words: its counts, one material of the body's own matter, its heights, then
 *  its quads' material ranks. */
function fieldWords({ samples, scale, heights, holes }: Extract<Shape, { type: 'heightField' }>) {
  const data = new Uint32Array(4 + samples ** 2 + (samples - 1) ** 2),
    floats = new Float32Array(data.buffer)
  data.set([samples, 1])
  floats.set([NaN, NaN], 2)
  floats.set(heights, 4)
  if (holes)
    data.set(
      Array.from(holes, (hole) => (hole ? HEIGHT_FIELD_HOLE : 0)),
      4 + samples ** 2,
    )
  return { kind: SHAPE.heightField, size: scale, data }
}

export function shapeWords(shape: Shape): ShapeWords {
  switch (shape.type) {
    case 'hull':
      return { kind: SHAPE.hull, size: NO_SIZE, vertices: shape.points }
    case 'compound':
      return compoundWords(shape.parts)
    case 'mesh': {
      const { positions: vertices, indices: data } = shape
      return { kind: SHAPE.triangles, size: NO_SIZE, vertices, data }
    }
    case 'heightField':
      return fieldWords(shape)
    default:
      return primitiveWords(shape)
  }
}
