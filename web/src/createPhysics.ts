import {
  createDebrisDriver,
  DEBRIS_DRIVER,
  type DebrisDriver,
} from '../../drivers/debris-gpu/debrisDriver.ts'
import type { BodyOptions } from './body.ts'
import { stopsDebris } from './filter.ts'
import type { Driver } from './driver.ts'
import { createJoltDriver, type JoltDriverOptions } from './jolt/joltDriver.ts'
import { STEP } from './settings.ts'
import { packagedWasm } from './wasm.ts'
import { createWorld, type Fallback } from './world.ts'

export type PhysicsOptions = Partial<JoltDriverOptions> & {
  /** The host's own device, which it keeps: debris are stepped on it. */
  gpu?: GPUDevice
  /** The most debris at once on the GPU. */
  debris?: number
  /** Told when bodies do not run where their role prefers, once a reason: no GPU device, one lost
   *  while it ran, a static shape the GPU cannot meet. */
  onFallback?: (fallback: Fallback) => void
}

/** `debris` refusing what it cannot honour: it tells no contact and sweeps no body. It is not told of
 *  a static body that debris pass through. */
const withinReach = (debris: DebrisDriver): Driver => ({
  ...debris,
  serves(body) {
    if (body.contacts) return 'it tells no contact'
    if (body.continuous) return 'it sweeps no body along its move'
    return debris.serves(body)
  },
  addStatic: (id, body) => void (stopsDebris(body) && debris.addStatic(id, body)),
})

export type Physics = Awaited<ReturnType<typeof createPhysics>>

/** A world of bodies, each run by the driver its role routes it to. */
export async function createPhysics(options: PhysicsOptions = {}) {
  const { gpu, debris: capacity, onFallback, ...own } = options,
    missing: Record<string, string> = {}
  const jolt = await createJoltDriver({ ...own, wasm: own.wasm ?? (await packagedWasm()) })
  const debris = gpu
    ? await createDebrisDriver({ device: gpu, capacity, gravity: own.gravity }).catch(
        (error: unknown) => {
          missing[DEBRIS_DRIVER] = error instanceof Error ? error.message : String(error)
          return undefined
        },
      )
    : undefined
  if (!gpu) missing[DEBRIS_DRIVER] = 'the host gave no GPU device'
  const drivers: Driver[] = debris ? [withinReach(debris), jolt] : [jolt]
  const world = createWorld({ drivers, missing, onFallback })
  return {
    ...world,
    add: (body: BodyOptions) => world.add(body),
    /** One fixed step, of a sixtieth of a second by default. The GPU records its own in `encoder`,
     *  where one is given: submit it, then call `submitted`. */
    step: (seconds = STEP, encoder?: GPUCommandEncoder) => world.step(seconds, encoder),
    ...{ moveTo: jolt.moveTo, contacts: jolt.contacts },
    ...{ castRay: jolt.castRay, castShape: jolt.castShape, overlap: jolt.overlap },
    ...{ addJoint: jolt.addJoint, removeJoint: jolt.removeJoint, setMotor: jolt.setMotor },
    /** The Jolt module and its raw command words, for the roles with no page yet
     *  (`trillion3d-physics/jolt`). */
    jolt,
    /** Where the GPU holds the debris, none without one: what a host draws the flying ones from, the
     *  origin their places are from, and the view out of which they are paused. */
    gpuDebris: debris && {
      ...{ records: debris.records, slotOf: debris.slotOf },
      ...{ origin: debris.origin, setOrigin: debris.setOrigin, setView: debris.setView },
    },
  }
}
