// The contract a driver holds: one engine behind it, and no other driver known.
import type { Body, BodyState } from './body.ts'

export type Pose = {
  /** Metres. */
  position: [number, number, number]
  /** A unit quaternion `x, y, z, w`. */
  rotation: [number, number, number, number]
  /** Whether the body is there now: a driver that cannot read a moving body gives where it started. */
  exact: boolean
}

export interface Driver {
  readonly name: string
  /** Whether it takes `body` now; else why not, in words. */
  serves(body: Body): true | string
  add(id: number, body: Body): void
  remove(id: number): void
  /** One fixed step. A driver on a GPU records it in `encoder` where the host gives one, and submits
   *  nothing: the host submits it, then calls `submitted`. Any other driver leaves `encoder` alone. */
  step(seconds: number, encoder?: GPUCommandEncoder): void
  /** Told once the host submitted the encoder it gave `step`: only then may a read-back be mapped. */
  submitted?(): void
  pose(id: number): Pose
  /** The last state known of a body: what another driver goes on from. */
  state(id: number): BodyState
  dispose(): void
  /** Why it can hold its bodies no more, none while it can: they then go to the next driver. */
  stopped?(): string | undefined
  /** The static bodies, told to a driver that does not simulate them and whose own meet them. */
  addStatic?(id: number, body: Body): void
  removeStatic?(id: number): void
  /** What a game does to a body: absent, the driver cannot. */
  setVelocity?(id: number, linear: ArrayLike<number>, angular?: ArrayLike<number>): void
  impulse?(id: number, impulse: ArrayLike<number>, point?: ArrayLike<number>): void
  teleport?(id: number, position: ArrayLike<number>, rotation: ArrayLike<number>): void
}
