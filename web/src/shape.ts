// The shapes a body may have, checked as the game writes them.
import { from, numbers, unit } from './check.ts'

/** The shapes a compound is made of. */
export type Primitive =
  | { type: 'box'; halfExtents: ArrayLike<number> }
  | { type: 'sphere'; radius: number }
  /** Upright along y: `halfHeight` is its cylinder's alone, without the two half balls. */
  | { type: 'capsule'; halfHeight: number; radius: number }
  /** Upright along y. */
  | { type: 'cylinder'; halfHeight: number; radius: number }

/** One shape of a compound, and where it is in the body's frame. */
export type Part = {
  shape: Primitive
  /** The body's own place by default. */
  position?: ArrayLike<number>
  rotation?: ArrayLike<number>
}

export type Shape =
  | Primitive
  /** The convex hull of `points`, three numbers a point. */
  | { type: 'hull'; points: ArrayLike<number> }
  /** Several shapes that move as one. With a density, matter counts twice where two overlap. */
  | { type: 'compound'; parts: readonly Part[] }
  /** Never dynamic. Three numbers a vertex, three indices a triangle, counter-clockwise seen from
   *  its front. */
  | { type: 'mesh'; positions: ArrayLike<number>; indices: ArrayLike<number> }
  /** Static. `samples` heights a side, row by row along x; `scale` is a quad's width, the height's
   *  factor, from 0, and a quad's depth; `holes` has a value other than 0 for each quad that is none. */
  | {
      type: 'heightField'
      samples: number
      scale: ArrayLike<number>
      heights: ArrayLike<number>
      holes?: ArrayLike<number>
    }

/** Finite coordinates, three a point. */
function points(what: string, values: ArrayLike<number>) {
  const out = Float32Array.from(values)
  if (out.length % 3 || !out.every(Number.isFinite))
    throw new RangeError(`the ${what} are not finite numbers, three a point`)
  return out
}

function checkedPart({ shape, position = [0, 0, 0], rotation = [0, 0, 0, 1] }: Part) {
  const own = checkedShape(shape)
  if (!isPrimitive(own)) throw new RangeError(`a compound has no "${own.type}" part`)
  return {
    shape: own,
    position: numbers('a part position', position, 3),
    rotation: unit('a part rotation', rotation, 4),
  }
}

export const isPrimitive = (shape: Shape): shape is Primitive =>
  ['box', 'sphere', 'capsule', 'cylinder'].includes(shape.type)

/** The scale of a height field: bodies fall through one of no width, or turned inside out. */
function fieldScale(scale: ArrayLike<number>) {
  const [width, height, depth] = numbers('scale', scale, 3)
  return [
    from('the width in scale', width, 0, true),
    from('the height factor in scale', height, 0),
    from('the depth in scale', depth, 0, true),
  ]
}

/** `shape` checked and copied, so a later write to the game's arrays moves nothing. */
export function checkedShape(shape: Shape): Shape {
  switch (shape.type) {
    case 'box': {
      const halfExtents = numbers('halfExtents', shape.halfExtents, 3)
      for (const half of halfExtents) from('a half extent', half, 0, true)
      return { type: 'box', halfExtents }
    }
    case 'sphere':
      return { type: 'sphere', radius: from('radius', shape.radius, 0, true) }
    case 'capsule':
    case 'cylinder':
      return {
        type: shape.type,
        halfHeight: from('halfHeight', shape.halfHeight, 0, true),
        radius: from('radius', shape.radius, 0, true),
      }
    case 'hull': {
      const own = points('hull points', shape.points)
      if (own.length < 12) throw new RangeError('a hull has 4 points or more')
      return { type: 'hull', points: own }
    }
    case 'compound':
      if (!shape.parts.length) throw new RangeError('the compound has no part')
      return { type: 'compound', parts: shape.parts.map(checkedPart) }
    case 'mesh': {
      const positions = points('mesh positions', shape.positions),
        indices = Uint32Array.from(shape.indices),
        vertices = positions.length / 3
      if (!indices.length || indices.length % 3)
        throw new RangeError('the mesh indices are none, or not three a triangle')
      if (indices.some((index) => index >= vertices))
        throw new RangeError(`a mesh index names no vertex of its ${vertices}`)
      return { type: 'mesh', positions, indices }
    }
    case 'heightField': {
      const { samples, holes } = shape
      if (!Number.isInteger(samples) || samples < 3)
        throw new RangeError(`a height field has ${samples} samples a side, not 3 or more`)
      const heights = numbers('heights', shape.heights, samples ** 2),
        quads = (samples - 1) ** 2
      if (holes && holes.length !== quads) throw new RangeError(`holes is not ${quads} values`)
      return {
        type: 'heightField',
        samples,
        heights,
        scale: fieldScale(shape.scale),
        ...(holes && { holes: Uint8Array.from(holes, (hole) => (hole ? 1 : 0)) }),
      }
    }
    default:
      throw new RangeError(`no shape is called "${(shape as { type: unknown }).type}"`)
  }
}
