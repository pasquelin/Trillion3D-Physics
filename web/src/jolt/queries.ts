// Scene queries: what a ray, a swept shape or a still shape meets among the bodies as they are now.
import { numbers, unit } from '../check.ts'
import { CHANNEL, channelMask, EVERY_CHANNEL } from '../filter.ts'
import { checkedShape, type Primitive } from '../shape.ts'
import { maskWords } from './commands.ts'
import {
  CAST_AT,
  CAST_STOP,
  CAST_WORDS,
  NO_INDEX,
  OVERLAP,
  OVERLAP_AT,
  OVERLAP_WORDS,
  QUERY_SHAPE,
} from './layout.ts'
import type { JoltModule } from './module.ts'
import { primitiveWords } from './shapeWords.ts'

export type QueryOptions = {
  /** The channels whose bodies it meets: every one but the sensors' by default. Debris are never
   *  met. */
  channels?: readonly number[]
  /** A body it passes through. */
  ignore?: number
}

/** The shapes a query takes. */
export type QueryShape = Exclude<Primitive, { type: 'cylinder' }>

export type Hit = {
  /** The body met; undefined for one that raw command words added, which has no id and which an
   *  overlap leaves out. */
  id: number | undefined
  /** How far along the travel, from 0 to 1. */
  fraction: number
  /** Where it was met, metres. */
  point: [number, number, number]
  /** Of length 1, out of the body met. */
  normal: [number, number, number]
}

const SOLID = EVERY_CHANNEL & ~channelMask([CHANNEL.sensor])

/** What the queries ask of the driver. */
type Scene = {
  module: JoltModule
  /** Runs the commands that wait, so that a query sees what the game did since the step. */
  flush: () => void
  engineOf: (id: number) => number
  bodyOf: (engine: number) => number | undefined
}

/** The words every query has: its shape, the channels it seeks and the body it ignores. */
function queryWords(
  scene: Scene,
  count: number,
  options: QueryOptions,
  at: { sought: number; ignored: number },
) {
  const { channels, ignore } = options,
    words = new Uint32Array(count)
  words.set(maskWords(channels ? channelMask(channels) : SOLID), at.sought)
  words[at.ignored] = ignore === undefined ? NO_INDEX : scene.engineOf(ignore)
  return { words, floats: new Float32Array(words.buffer) }
}

function sweptShape(shape: QueryShape) {
  const own = checkedShape(shape)
  if (!(own.type in QUERY_SHAPE))
    throw new RangeError(`a query takes a sphere, a box or a capsule, not a "${own.type}"`)
  const { type } = own as QueryShape
  return { kind: QUERY_SHAPE[type], size: primitiveWords(own as QueryShape).size }
}

export function createQueries(scene: Scene) {
  function cast(
    { kind, size }: { kind: number; size: ArrayLike<number> },
    origin: ArrayLike<number>,
    travel: ArrayLike<number>,
    options: QueryOptions = {},
  ): Hit | undefined {
    const { words, floats } = queryWords(scene, CAST_WORDS, options, CAST_AT)
    words[CAST_AT.kind] = kind
    words[CAST_AT.stop] = CAST_STOP.sought
    floats.set(numbers('origin', origin, 3), CAST_AT.origin)
    floats.set(numbers('travel', travel, 3), CAST_AT.travel)
    floats.set(size, CAST_AT.extents)
    if (!Array.from(travel).some(Boolean)) throw new RangeError('travel is all zeros')
    scene.flush()
    const hit = scene.module.cast(words)
    if (!hit) return undefined
    const [, fraction, x, y, z, nx, ny, nz] = new Float32Array(hit.buffer)
    return { id: scene.bodyOf(hit[0]), fraction, point: [x, y, z], normal: [nx, ny, nz] }
  }
  return {
    /** The first body a ray meets from `origin` along `travel`, metres: its length is the ray's. */
    castRay: (origin: ArrayLike<number>, travel: ArrayLike<number>, options?: QueryOptions) =>
      cast({ kind: 0, size: [] }, origin, travel, options),
    /** The first body a shape meets, moved without a turn from `origin` along `travel`. */
    castShape: (
      shape: QueryShape,
      origin: ArrayLike<number>,
      travel: ArrayLike<number>,
      options?: QueryOptions,
    ) => cast(sweptShape(shape), origin, travel, options),
    /** The ids of the bodies a shape at a place overlaps, in no order the game may count on. */
    overlap(
      shape: QueryShape,
      position: ArrayLike<number>,
      rotation: ArrayLike<number> = [0, 0, 0, 1],
      options: QueryOptions = {},
    ) {
      const { words, floats } = queryWords(scene, OVERLAP_WORDS, options, OVERLAP_AT),
        { kind, size } = sweptShape(shape)
      words[OVERLAP_AT.mode] = OVERLAP.multiSought
      words[OVERLAP_AT.shape] = kind
      floats.set(size, OVERLAP_AT.extents)
      floats.set(numbers('position', position, 3), OVERLAP_AT.position)
      floats.set(unit('rotation', rotation, 4), OVERLAP_AT.rotation)
      scene.flush()
      return scene.module
        .overlap(words)
        .map(scene.bodyOf)
        .filter((id) => id !== undefined)
    },
  }
}
