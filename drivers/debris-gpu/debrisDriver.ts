// Debris on the host's GPU device, as a driver: each body a record of the step, the static world a
// tree over its triangles, and the records read back late for what came to rest.
import type { Body } from '../../web/src/body.ts'
import type { Driver, Pose } from '../../web/src/driver.ts'
import { GRAVITY, PENETRATION_SLOP, RESTITUTION_THRESHOLD } from '../../web/src/settings.ts'
import { createDebrisGpu } from './debrisGpu.ts'
import { DEBRIS_AT, DEBRIS_BODY_FLOATS, DEBRIS_STATE } from './debrisLayout.ts'
import { createDebrisReader } from './debrisReader.ts'
import { debrisShape, settled, touches, writeDebris } from './debrisRecord.ts'
import { staticTriangles } from './staticTriangles.ts'

export const DEBRIS_DRIVER = 'debris-gpu'

/** Steps from a read of the records to the next: a body is told at rest a quarter of a second late. */
const READ_EVERY = 15

export type DebrisDriverOptions = {
  /** The host's: the driver opens none, and leaves it open. */
  device: GPUDevice
  /** The most debris at once, 16384 by default: 176 bytes each on the GPU, twice. */
  capacity?: number
  gravity?: ArrayLike<number>
}

/** What a driver knows of one of its bodies. */
type Held = {
  slot: number
  body: Body
  /** At rest, its record exact. */
  rests: boolean
  /** The reads asked before its record was last written: theirs is an older one. */
  since: number
}

export type DebrisDriver = Awaited<ReturnType<typeof createDebrisDriver>>

export async function createDebrisDriver(options: DebrisDriverOptions) {
  const { device, capacity = 16384, gravity = GRAVITY } = options
  const gpu = await createDebrisGpu(device, capacity)
  /** The last records known, a body's start until one is read. */
  const records = new Float32Array(DEBRIS_BODY_FLOATS * capacity),
    held = new Map<number, Held>(),
    free: number[] = [],
    /** The static bodies the step cannot meet, and why. */
    unmet = new Map<number, string>()
  let used = 0,
    flying = 0,
    steps = 0,
    worldChanged = true,
    stepOf = { dt: 0, count: 0 },
    /** A step is in an encoder of the host's, not submitted as far as it said. */
    recorded = false,
    disposed = false,
    failed: string | undefined,
    /** Why the device takes no static world such as this one. */
    unfit: string | undefined

  device.lost.then(({ message }) => {
    failed = `the GPU device was lost${message && `: ${message}`}`
  })
  const recordOf = (slot: number) =>
    records.subarray(DEBRIS_BODY_FLOATS * slot, DEBRIS_BODY_FLOATS * (slot + 1))
  const reader = createDebrisReader(device, gpu.bodies, (read, copy) => {
    if (disposed) return
    for (const one of held.values()) {
      const at = DEBRIS_BODY_FLOATS * one.slot
      if (one.rests || one.since >= copy) continue
      const record = recordOf(one.slot)
      record.set(read.subarray(at, at + DEBRIS_BODY_FLOATS))
      one.rests = settled(record)
      if (one.rests) flying--
    }
  })

  const heldOf = (id: number) => {
    const one = held.get(id)
    if (!one) throw new RangeError(`no debris has the id ${id}`)
    return one
  }
  const changeWorld = () => {
    worldChanged = true
    unfit = undefined
  }
  /** Sends what changed of the static world; one the device has no room for stops the driver. A step
   *  recorded and not submitted still reads the last world: the new one waits for its submit. */
  function sendWorld() {
    if (!worldChanged || recorded) return
    worldChanged = false
    try {
      gpu.sendWorld()
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      unfit = error.message
    }
  }
  const stopped = () => failed ?? unfit ?? unmet.values().next().value

  const driver = {
    name: DEBRIS_DRIVER,
    /** The records every step writes (`DEBRIS_AT`, `DEBRIS_BODY_FLOATS`): what a host draws flying
     *  debris from, on the same device, with no read. Between two steps it draws them between the
     *  previous pose and the pose. */
    records: gpu.bodies,
    /** The record of body `id` in them; none when this driver does not hold it. */
    slotOf: (id: number) => held.get(id)?.slot,
    stopped,
    serves(body: Body) {
      if (body.meets !== 'static') return `a ${body.role} meets bodies that move`
      if (!debrisShape(body.shape)) return `it has no contact for the shape "${body.shape.type}"`
      if (held.size === capacity) return `its ${capacity} places are taken`
      return true
    },
    add(id: number, body: Body) {
      const slot = free.pop() ?? used++
      writeDebris(records, slot, body)
      gpu.write(slot, recordOf(slot).slice())
      held.set(id, { slot, body, rests: body.asleep, since: reader.copies() })
      if (!body.asleep) flying++
    },
    remove(id: number) {
      const { slot, rests } = heldOf(id)
      held.delete(id)
      free.push(slot)
      if (!rests) flying--
      gpu.write(slot, recordOf(slot).fill(0).slice())
    },
    addStatic(id: number, { shape, position, rotation, friction, restitution }: Body) {
      const triangles = staticTriangles(shape)
      if (typeof triangles === 'string') unmet.set(id, triangles)
      else gpu.statics.add(id, { triangles, position, rotation, friction, restitution })
      changeWorld()
    },
    /** What rested may have rested on it: a body in reach of its box is awake again, and sleeps where
     *  it still stands. One not yet read at rest may be anywhere: it is awake too. */
    removeStatic(id: number) {
      const gone = gpu.statics.remove(id)
      if (!gone && !unmet.delete(id)) return
      changeWorld()
      if (!gone) return
      for (const one of held.values()) {
        if (one.rests && !touches(recordOf(one.slot), gone)) continue
        if (one.rests) flying++
        one.rests = false
        one.since = reader.copies()
        gpu.wake(one.slot)
      }
    },
    /**
     * One fixed step. Alone, it is submitted at once. With `encoder`, it is recorded there, in a pass
     * of its own: the host submits that encoder, then calls `submitted`. Several steps may be recorded
     * before one submit, all of `seconds`. A body added or removed between them is so for them all.
     */
    step(seconds: number, encoder?: GPUCommandEncoder) {
      if (!flying || stopped()) return
      if (recorded && (!encoder || seconds !== stepOf.dt))
        throw new Error('a recorded step is not submitted: submit it, then call submitted()')
      sendWorld()
      if (unfit) return
      if (stepOf.dt !== seconds || stepOf.count !== used) {
        stepOf = { dt: seconds, count: used }
        const bounceFrom = RESTITUTION_THRESHOLD * seconds
        gpu.setStep({ gravity, dt: seconds, bounceFrom, slop: PENETRATION_SLOP }, used)
      }
      const label = 'Trillion3D debris',
        into = encoder ?? device.createCommandEncoder({ label }),
        pass = into.beginComputePass({ label })
      gpu.encode(pass)
      pass.end()
      if (++steps % READ_EVERY === 0) reader.copy(into, used)
      recorded = true
      if (encoder) return
      device.queue.submit([into.finish()])
      driver.submitted()
    },
    /** Told by the host once it submitted every encoder it gave `step`: the read-back recorded there
     *  is mapped from now on, never before. */
    submitted() {
      recorded = false
      reader.read()
    },
    pose(id: number): Pose {
      const { slot, body, rests } = heldOf(id)
      const { position, rotation } = rests ? stateAt(slot) : body
      return {
        position: [position[0], position[1], position[2]],
        rotation: [rotation[0], rotation[1], rotation[2], rotation[3]],
        exact: rests,
      }
    },
    state: (id: number) => stateAt(heldOf(id).slot),
    dispose() {
      disposed = true
      held.clear()
      reader.dispose()
      gpu.dispose()
    },
  }
  function stateAt(slot: number) {
    const record = recordOf(slot),
      field = (at: number, count: number) => Array.from(record.subarray(at, at + count))
    return {
      position: field(DEBRIS_AT.position, 3),
      rotation: field(DEBRIS_AT.rotation, 4),
      linear: field(DEBRIS_AT.linear, 3),
      angular: field(DEBRIS_AT.angular, 3),
      asleep: record[DEBRIS_AT.state] === DEBRIS_STATE.asleep,
    }
  }
  return driver satisfies Driver
}
