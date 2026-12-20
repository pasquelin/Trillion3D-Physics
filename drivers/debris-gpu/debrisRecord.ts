import type { Body, Shape } from '../../web/src/body.ts'
import { AHEAD } from './debrisContactsWgsl.ts'
import { DEBRIS_AT, DEBRIS_BODY_FLOATS, DEBRIS_SHAPE, DEBRIS_STATE } from './debrisLayout.ts'

/** What a record is written from. */
export type DebrisStart = Pick<
  Body,
  | 'shape'
  | 'position'
  | 'rotation'
  | 'linear'
  | 'angular'
  | 'asleep'
  | 'friction'
  | 'restitution'
  | 'damping'
  | 'gravityScale'
  | 'maxAngularVelocity'
>

/** The record's kind and half sizes of a shape the GPU step has a contact for; none for another. */
export function debrisShape(shape: Shape): { kind: number; half: number[] } | undefined {
  if (shape.type === 'box') return { kind: DEBRIS_SHAPE.box, half: Array.from(shape.halfExtents) }
  if (shape.type === 'sphere') return { kind: DEBRIS_SHAPE.sphere, half: [shape.radius, 0, 0] }
  if (shape.type === 'capsule')
    return { kind: DEBRIS_SHAPE.capsule, half: [shape.halfHeight, shape.radius, 0] }
  return undefined
}

/** A capsule's inertia per unit of mass, about its axis then across it: its cylinder of half height
 *  `h` and its two half balls of radius `r`, each at its share of the volume. */
function capsuleInertia(h: number, r: number) {
  const cylinder = 2 * h,
    ball = (4 / 3) * r,
    total = cylinder + ball
  const along = (cylinder * 0.5 * r * r + ball * 0.4 * r * r) / total
  const across =
    (cylinder * (r * r * 0.25 + (h * h) / 3) + ball * (0.4 * r * r + h * h + 0.75 * h * r)) / total
  return [across, along, across]
}

/** The inertia per unit of mass of `kind` at `size`, about its three axes. */
function inertiaOf(kind: number, [x, y, z]: readonly number[]) {
  if (kind === DEBRIS_SHAPE.sphere) return [0.4 * x * x, 0.4 * x * x, 0.4 * x * x]
  if (kind === DEBRIS_SHAPE.capsule) return capsuleInertia(x, y)
  return [(y * y + z * z) / 3, (x * x + z * z) / 3, (x * x + y * y) / 3]
}

/** Writes `body` as record `slot` of `floats`. Its shape is one `debrisShape` takes. */
export function writeDebris(floats: Float32Array, slot: number, body: DebrisStart) {
  const at = slot * DEBRIS_BODY_FLOATS,
    { kind, half } = debrisShape(body.shape)!
  const put = (field: number, values: ArrayLike<number>) => floats.set(values, at + field)
  put(DEBRIS_AT.position, body.position)
  floats[at + DEBRIS_AT.maxSpin] = body.maxAngularVelocity
  put(DEBRIS_AT.rotation, body.rotation)
  put(DEBRIS_AT.linear, body.linear)
  floats[at + DEBRIS_AT.still] = 0
  put(DEBRIS_AT.angular, body.angular)
  floats[at + DEBRIS_AT.state] = body.asleep ? DEBRIS_STATE.asleep : DEBRIS_STATE.awake
  put(DEBRIS_AT.half, half)
  floats[at + DEBRIS_AT.shape] = kind
  put(
    DEBRIS_AT.invInertia,
    inertiaOf(kind, half).map((i) => 1 / i),
  )
  floats[at + DEBRIS_AT.gravityScale] = body.gravityScale
  put(DEBRIS_AT.matter, [body.friction, body.restitution, ...body.damping])
  put(DEBRIS_AT.at, body.position)
  put(DEBRIS_AT.facing, body.rotation)
  put(DEBRIS_AT.previousPosition, body.position)
  put(DEBRIS_AT.previousRotation, body.rotation)
}

/** Whether the body of `record`, its place from `origin`, turned any way and gone up to `gone` metres
 *  since, may touch the box about `centre`. */
export function touches(
  record: Float32Array,
  origin: readonly number[],
  { centre, half }: { centre: number[]; half: number[] },
  gone: number,
) {
  const at = DEBRIS_AT.half,
    // No point of any of its shapes is farther from its centre than its half sizes together.
    reach = record[at] + record[at + 1] + record[at + 2] + AHEAD + gone
  return centre.every(
    (v, a) => Math.abs(record[DEBRIS_AT.position + a] + origin[a] - v) <= half[a] + reach,
  )
}

/** Whether the steps to come leave `record` as it is while the view stays: at rest or paused, its
 *  previous pose its own. */
export function steady(record: Float32Array) {
  const same = (a: number, b: number, count: number) => {
    for (let k = 0; k < count; k++) if (record[a + k] !== record[b + k]) return false
    return true
  }
  return (
    record[DEBRIS_AT.state] !== DEBRIS_STATE.awake &&
    same(DEBRIS_AT.position, DEBRIS_AT.previousPosition, 3) &&
    same(DEBRIS_AT.rotation, DEBRIS_AT.previousRotation, 4)
  )
}
