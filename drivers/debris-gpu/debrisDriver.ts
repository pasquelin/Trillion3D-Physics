// Debris on the host's GPU device, as a driver: each body a record of the step, the static world a
// tree over its triangles, and the records read back late for what came to rest.
import type { Body } from '../../web/src/body.ts'
import { from, numbers, unit } from '../../web/src/check.ts'
import type { Driver, Pose } from '../../web/src/driver.ts'
import { stopsDebris } from '../../web/src/filter.ts'
import { GRAVITY, PENETRATION_SLOP, RESTITUTION_THRESHOLD } from '../../web/src/settings.ts'
import { createDebrisGpu } from './debrisGpu.ts'
import { DEBRIS_AT, DEBRIS_BODY_FLOATS, DEBRIS_STATE } from './debrisLayout.ts'
import { createDebrisReader } from './debrisReader.ts'
import { debrisShape, steady, touches, writeDebris } from './debrisRecord.ts'
import { staticTriangles } from './staticTriangles.ts'
import { countsOf, staticTree, type StaticTree } from './staticWorld.ts'

export const DEBRIS_DRIVER = 'debris-gpu'

/** Steps from a read of the records to the next: a body is told at rest a quarter of a second late. */
const READ_EVERY = 15

export type DebrisDriverOptions = {
  /** The host's: the driver opens none, and leaves it open. */
  device: GPUDevice
  /** The most debris at once, 16384 by default: 176 bytes each on the GPU, twice. */
  capacity?: number
  /** Live: read again as the view or the origin moves. */
  gravity?: ArrayLike<number>
  /** Where the records are measured from at first, in whole metres: the world's origin by default. */
  origin?: ArrayLike<number>
}

/** What a driver knows of one of its bodies. */
type Held = {
  slot: number
  body: Body
  /** At rest, its record exact. */
  rests: boolean
  /** The reads asked before its record was last written: theirs is an older one. */
  since: number
  /** What its record is measured from: the origin as it was written or read. */
  from: readonly number[]
  /** The time simulated when it was, s. */
  when: number
}

export type DebrisDriver = Awaited<ReturnType<typeof createDebrisDriver>>

/** `at` as an origin. Whole metres alone: 32 bits hold them, so no record is rounded for a move. */
function wholeMetres(at: ArrayLike<number>): readonly number[] {
  const out = Array.from(at)
  if (out.length !== 3 || !out.every((v) => Number.isInteger(v) && Math.fround(v) === v))
    throw new RangeError(`the origin ${out} is not three whole numbers of metres`)
  return out
}

/** `tree` if its buffers hold whole nodes and whole triangles: one already transferred holds none. */
function wholeTree(tree: StaticTree): StaticTree {
  const { nodes, triangles } = countsOf(tree)
  if (!(nodes && triangles) || !Number.isInteger(nodes) || !Number.isInteger(triangles))
    throw new RangeError(`a static tree of ${nodes} nodes and ${triangles} triangles is not whole`)
  return tree
}

/** Why `device` is lost, once it is. Apart from the driver: the device lives on after it, and what it
 *  holds must not hold the driver's memory. */
function lossOf(device: GPUDevice) {
  const loss: { reason?: string } = {}
  device.lost.then(({ message }) => {
    loss.reason = `the GPU device was lost${message && `: ${message}`}`
  })
  return loss
}

export async function createDebrisDriver(options: DebrisDriverOptions) {
  const { device, capacity = 16384, gravity = GRAVITY } = options
  numbers('gravity', gravity, 3)
  const gpu = await createDebrisGpu(device, capacity)
  /** The last records known, a body's start until one is read. */
  const records = new Float32Array(DEBRIS_BODY_FLOATS * capacity),
    held = new Map<number, Held>(),
    free: number[] = [],
    /** Those to wake with the next static world sent: never before it, or a step recorded and not
     *  submitted would have them sleep again on the ground they lose. */
    waking = new Set<Held>(),
    /** The static bodies the step cannot meet, and why. */
    unmet = new Map<number, string>()
  let used = 0,
    flying = 0,
    steps = 0,
    /** The time simulated, s, and what it was as the read under way was asked. */
    clock = 0,
    readClock = 0,
    worldChanged = true,
    stepOf = { dt: 0, count: 0 },
    /** Where the world is seen from: everywhere at first. */
    view = { eye: [0, 0, 0], facing: [0, 0, 0], halfCone: 0, range: 0 },
    /** The view or the origin moved since the parameters were sent. */
    viewChanged = false,
    /** The reads asked before the view last changed. */
    viewSince = 0,
    /** No body moves until something changes: each rests, or is out of view. */
    idle = false,
    /** A step is in an encoder of the host's, not submitted as far as it said. */
    recorded = false,
    origin = wholeMetres(options.origin ?? [0, 0, 0]),
    /** The origin as the read under way was asked. */
    readFrom = origin,
    disposed = false,
    /** Why the device takes no static world such as this one. */
    unfit: string | undefined

  const loss = lossOf(device)
  const recordOf = (slot: number) =>
    records.subarray(DEBRIS_BODY_FLOATS * slot, DEBRIS_BODY_FLOATS * (slot + 1))
  const reader = createDebrisReader(device, gpu.bodies, (read, copy) => {
    if (disposed) return
    let moving = viewSince >= copy
    for (const one of held.values()) {
      const at = DEBRIS_BODY_FLOATS * one.slot
      if (one.rests) continue
      if (one.since >= copy || waking.has(one)) {
        moving = true
        continue
      }
      const record = recordOf(one.slot)
      record.set(read.subarray(at, at + DEBRIS_BODY_FLOATS))
      one.from = readFrom
      one.when = readClock
      const stays = steady(record)
      one.rests = stays && record[DEBRIS_AT.state] === DEBRIS_STATE.asleep
      if (one.rests) flying--
      moving ||= !stays
    }
    idle = !moving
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
      gpu.sendWorld(origin)
      for (const one of waking) {
        gpu.wake(one.slot)
        one.since = reader.copies()
      }
      waking.clear()
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      unfit = error.message
    }
  }
  const submittedBefore = (what: string) => {
    if (recorded)
      throw new Error(`${what}: a recorded step is not submitted. Submit it, then call submitted()`)
  }
  /** The farthest a body may have gone since its record was written: at its speed, and falling. */
  function goneSince({ slot, when }: Held) {
    const late = clock - when,
      record = recordOf(slot),
      speed = Math.hypot(...record.subarray(DEBRIS_AT.linear, DEBRIS_AT.linear + 3)),
      pull = Math.hypot(gravity[0], gravity[1], gravity[2])
    return late * (speed + pull * Math.abs(record[DEBRIS_AT.gravityScale]) * late)
  }
  const stopped = () => loss.reason ?? unfit ?? unmet.values().next().value

  const driver = {
    name: DEBRIS_DRIVER,
    /** The records every step writes (`DEBRIS_AT`, `DEBRIS_BODY_FLOATS`), their places from
     *  `origin()`: what a host draws flying debris from, on the same device, with no read. Between two
     *  steps it draws them between the previous pose and the pose. */
    records: gpu.bodies,
    /** The record of body `id` in them; none when this driver does not hold it. */
    slotOf: (id: number) => held.get(id)?.slot,
    stopped,
    serves(body: Body) {
      if (body.meets !== 'static') return `a ${body.role} meets bodies that move`
      if (body.contacts) return 'it tells no contact'
      if (body.continuous) return 'it sweeps no body along its move'
      if (!debrisShape(body.shape)) return `it has no contact for the shape "${body.shape.type}"`
      if (held.size === capacity) return `its ${capacity} places are taken`
      return true
    },
    add(id: number, body: Body) {
      const slot = free.pop() ?? used++
      const position = Array.from(body.position, (v, a) => v - origin[a])
      writeDebris(records, slot, { ...body, position })
      gpu.write(slot, recordOf(slot))
      const since = reader.copies()
      held.set(id, { slot, body, rests: body.asleep, since, from: origin, when: clock })
      if (body.asleep) return
      flying++
      idle = false
    },
    remove(id: number) {
      const one = heldOf(id),
        { slot, rests } = one
      held.delete(id)
      waking.delete(one)
      free.push(slot)
      if (!rests) flying--
      gpu.write(slot, recordOf(slot).fill(0))
    },
    /** A static body debris stop on; one they pass through is left out, and none is met any more once
     *  the device is lost. */
    addStatic(id: number, body: Body) {
      if (loss.reason || !stopsDebris(body)) return
      const { shape, position, rotation, friction, restitution } = body
      const triangles = staticTriangles(shape)
      if (typeof triangles === 'string') {
        unmet.set(id, triangles)
        return changeWorld()
      }
      const tree = staticTree({ triangles, position, rotation, friction, restitution })
      if (tree) driver.addStaticTree(id, tree)
    },
    /** A static body whose tree is built already (`staticTree`), on another thread for one: its
     *  buffers are the driver's from here on. `removeStatic` takes it out. */
    addStaticTree(id: number, tree: StaticTree) {
      if (loss.reason) return
      gpu.statics.add(id, wholeTree(tree))
      changeWorld()
    },
    /** What rested may have rested on it: a body in reach of its box is awake again, and sleeps where
     *  it still stands. One not yet read at rest is in reach by how far it may have gone since. */
    removeStatic(id: number) {
      const gone = gpu.statics.remove(id)
      if (!gone && !unmet.delete(id)) return
      changeWorld()
      if (!gone) return
      for (const one of held.values()) {
        const record = recordOf(one.slot)
        // A step recorded and not submitted still has its ground: where it ends is not known yet.
        const reach = one.rests ? 0 : recorded ? Infinity : goneSince(one)
        if (!touches(record, one.from, gone, reach)) continue
        if (one.rests) flying++
        one.rests = false
        // Told so as well: a driver that stops now gives its bodies to the next by these records.
        record[DEBRIS_AT.state] = DEBRIS_STATE.awake
        waking.add(one)
        idle = false
      }
    },
    /**
     * One fixed step. Alone, it is submitted at once. With `encoder`, it is recorded there, in a pass
     * of its own: the host submits that encoder, then calls `submitted`. Several steps may be recorded
     * before one submit, all of `seconds`. A body or a view changed between them is so for them all.
     */
    step(seconds: number, encoder?: GPUCommandEncoder) {
      if (!flying || idle || stopped()) return
      if (!encoder || seconds !== stepOf.dt) submittedBefore('step')
      sendWorld()
      if (unfit) return
      if (viewChanged || stepOf.dt !== seconds || stepOf.count !== used) {
        viewChanged = false
        stepOf = { dt: seconds, count: used }
        const bounceFrom = RESTITUTION_THRESHOLD * seconds
        const seen = { ...view, eye: view.eye.map((v, a) => v - origin[a]) }
        gpu.setStep({ gravity, dt: seconds, bounceFrom, slop: PENETRATION_SLOP, view: seen }, used)
      }
      const label = 'Trillion3D debris',
        into = encoder ?? device.createCommandEncoder({ label }),
        pass = into.beginComputePass({ label })
      gpu.encode(pass)
      pass.end()
      clock += seconds
      if (++steps % READ_EVERY === 0 && reader.copy(into, used)) {
        readFrom = origin
        readClock = clock
      }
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
    /**
     * Measures every place on the GPU from `at`, in the world's whole metres, from now on: the records
     * a host reads, and the static world. 32 bits hold a place to a tenth of a millimetre within a
     * kilometre of the origin, to four millimetres at 50 km: a host moves it near its eye, as it goes.
     * The GPU takes the move from each record in a submit of its own, and no triangle is sent again.
     * `pose` and `state` stay in the world. Refused while a recorded step is not submitted.
     */
    setOrigin(at: ArrayLike<number>) {
      const next = wholeMetres(at),
        by = wholeMetres(next.map((v, a) => v - origin[a]))
      if (!by.some(Boolean)) return
      submittedBefore('setOrigin')
      origin = next
      worldChanged = true
      viewChanged = true
      if (used) gpu.shift(by, used)
    },
    origin: () => origin,
    /**
     * Where the world is seen from: a body whose box is farther than `range` metres from `eye`, or out
     * of the cone of `halfCone` radians about `facing`, is paused where it is, and goes on from there
     * with its speed once it is seen. It is the rule the Jolt driver holds for decorative bodies. No
     * range or no cone, at 0, limits nothing. A paused body costs the step one test; with no body in
     * view that moves, the driver records no step at all.
     */
    setView(eye: ArrayLike<number>, facing: ArrayLike<number>, halfCone: number, range: number) {
      const next = {
        ...{ eye: numbers('eye', eye, 3), facing: unit('facing', facing, 3) },
        ...{ halfCone: from('halfCone', halfCone, 0), range: from('range', range, 0) },
      }
      const flat = ({ eye, facing, halfCone, range }: typeof next) => [
        ...eye,
        ...facing,
        halfCone,
        range,
      ]
      const now = flat(view)
      if (flat(next).every((v, k) => v === now[k])) return
      view = next
      viewChanged = true
      viewSince = reader.copies()
      idle = false
    },
    pose(id: number): Pose {
      const one = heldOf(id)
      const { body, rests } = one,
        { position, rotation } = rests ? stateOf(one) : body
      return {
        position: [position[0], position[1], position[2]],
        rotation: [rotation[0], rotation[1], rotation[2], rotation[3]],
        exact: rests,
      }
    },
    state: (id: number) => stateOf(heldOf(id)),
    dispose() {
      disposed = true
      held.clear()
      reader.dispose()
      gpu.dispose()
    },
  }
  function stateOf({ slot, from }: Held) {
    const record = recordOf(slot),
      field = (at: number, count: number) => Array.from(record.subarray(at, at + count))
    return {
      position: field(DEBRIS_AT.position, 3).map((v, a) => v + from[a]),
      rotation: field(DEBRIS_AT.rotation, 4),
      linear: field(DEBRIS_AT.linear, 3),
      angular: field(DEBRIS_AT.angular, 3),
      asleep: record[DEBRIS_AT.state] === DEBRIS_STATE.asleep,
    }
  }
  return driver satisfies Driver
}
