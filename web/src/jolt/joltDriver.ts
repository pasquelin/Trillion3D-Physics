// Rigid bodies in Jolt Physics, as a driver: a body is a slot of the module, its commands wait for
// the next step, and its place is the last the module wrote.
import type { Body } from '../body.ts'
import type { Driver, Pose } from '../driver.ts'
import { GRAVITY, PENETRATION_SLOP, RESTITUTION_THRESHOLD, STEP } from '../settings.ts'
import { numbers, unit } from '../check.ts'
import { CommandWriter, KEPT_WORDS } from './commands.ts'
import { readContacts, type Contact } from './contacts.ts'
import { createJoints } from './joints.ts'
import { ASLEEP_BIT, BODY_INDEX, GENERATION_SHIFT, GENERATIONS, POSE_WORDS } from './layout.ts'
import { DEFAULT_BUDGET, EVENTS, openJolt, type JoltBudget } from './module.ts'
import { createQueries } from './queries.ts'

export const JOLT_DRIVER = 'jolt'

/** The roles this package writes the commands of. */
const SERVED = new Set(['prop', 'debris'])
/** Numbers of a body's state: its record without the first word. */
const STATE = POSE_WORDS - 1
/** The shapes Jolt builds from a game's own points, and may refuse. */
const BUILT = new Set(['hull', 'mesh', 'heightField'])

export type JoltDriverOptions = Partial<JoltBudget> & {
  /** The bytes of `joltPhysics.wasm`. */
  wasm: BufferSource
  gravity?: ArrayLike<number>
  /** Told, once each, what a step lost: a budget it ran out of, a body at no finite place. */
  onWarning?: (message: string) => void
}

export type JoltDriver = Awaited<ReturnType<typeof createJoltDriver>>

export async function createJoltDriver(options: JoltDriverOptions) {
  const { wasm, gravity = GRAVITY, onWarning, ...asked } = options
  const given = Object.entries(asked).filter(([, value]) => value !== undefined),
    budget: JoltBudget = { ...DEFAULT_BUDGET, ...Object.fromEntries(given) },
    pull = numbers('gravity', gravity, 3)
  const module = await openJolt(wasm, budget, {
    step: STEP,
    restitutionThreshold: RESTITUTION_THRESHOLD,
    penetrationSlop: PENETRATION_SLOP,
  })
  const commands = new CommandWriter(),
    held = new Map<number, { slot: number; body: Body }>(),
    /** Where the next step takes the kinematic bodies sent somewhere. */
    sent = new Map<number, { position: number[]; rotation: number[] }>(),
    /** The bodies removed whose last contacts Jolt has not told, by their engine ids. */
    left = new Map<number, number>(),
    /** Each slot's engine id, its body's id, its last state and whether it sleeps. */
    engines = new Uint32Array(budget.bodies),
    owners = new Float64Array(budget.bodies),
    states = new Float32Array(STATE * budget.bodies),
    asleep = new Uint8Array(budget.bodies),
    free: number[] = [],
    warned = new Set<string>()
  let used = 0,
    /** The contacts of the last step, and those told since. */
    contacts: Contact[] = [],
    newer: Contact[] = []
  commands.gravity(pull)

  const entryOf = (id: number) => {
    const entry = held.get(id)
    if (!entry) throw new RangeError(`Jolt holds no body of id ${id}`)
    return entry
  }
  const slotOf = (id: number) => entryOf(id).slot
  /** The body of an engine id; none for one that raw words added. */
  const bodyOf = (engine: number) => {
    const slot = engine & BODY_INDEX
    return engines[slot] === engine && held.has(owners[slot]) ? owners[slot] : undefined
  }
  /** Whether the contacts of `body` are told. Debris are heard of only where they ask: a game then
   *  hears the same from the GPU, which tells none. */
  const tells = (body: Body) => body.meets !== 'static' || body.contacts
  const toldBody = (engine: number) => {
    const id = bodyOf(engine)
    return id === undefined ? left.get(engine) : tells(entryOf(id).body) ? id : undefined
  }
  /** A prop, for what debris take on no driver. */
  function propOf(id: number) {
    const entry = held.get(id)
    if (!entry || entry.body.meets === 'static') throw new RangeError(`no prop has the id ${id}`)
    return { engine: engines[entry.slot], body: entry.body }
  }
  function poseOf(id: number): Pose {
    const at = STATE * slotOf(id)
    return {
      position: [states[at], states[at + 1], states[at + 2]],
      rotation: [states[at + 3], states[at + 4], states[at + 5], states[at + 6]],
      exact: true,
    }
  }
  /** Notes where the body in `slot` is. */
  function setPlace(slot: number, position: ArrayLike<number>, rotation: ArrayLike<number>) {
    states.set(position, STATE * slot)
    states.set(rotation, STATE * slot + 3)
  }
  function setSpeed(slot: number, linear: ArrayLike<number>, angular?: ArrayLike<number>) {
    commands.velocity(slot, linear)
    states.set(linear, STATE * slot + 7)
    if (!angular) return
    commands.angularVelocity(slot, angular)
    states.set(angular, STATE * slot + 10)
  }
  /** The slot of a dynamic body, refused to `act` otherwise. */
  function dynamicSlot(act: string, id: number) {
    const { slot, body } = entryOf(id)
    if (body.motion !== 'dynamic') throw new Error(`${act}: a ${body.motion} body takes no speed`)
    return slot
  }
  const warn = (message: string) => {
    if (warned.has(message)) return
    warned.add(message)
    onWarning?.(message)
  }
  function release(id: number) {
    const { slot, body } = entryOf(id)
    held.delete(id)
    sent.delete(id)
    joints.forget(id)
    if (tells(body)) left.set(engines[slot], id)
    free.push(slot)
    commands.remove(slot)
  }
  /** Runs the commands, then a step of `seconds`, or none for 0, and takes in what it wrote;
   *  answers whether Jolt refused the shape of the body `added`, and warns of any other. */
  function run(seconds: number, added?: number) {
    const words = module.step(commands.take(), seconds),
      floats = new Float32Array(words.buffer, words.byteOffset, words.length)
    for (let at = 0; at < words.length; at += POSE_WORDS) {
      const engine = (words[at] & ~ASLEEP_BIT) >>> 0,
        slot = engine & BODY_INDEX
      // A body the game wrote in raw words is none of these.
      if (bodyOf(engine) === undefined) continue
      states.set(floats.subarray(at + 1, at + POSE_WORDS), STATE * slot)
      asleep[slot] = words[at] >>> 31
    }
    newer.push(...readContacts(module.events(), toldBody))
    if (!module.owedLeaves()) left.clear()
    if (module.droppedEvents()) warn(`Jolt lost contacts: a step tells ${EVENTS} at most`)
    for (const budgetName of module.overflow())
      warn(`Jolt missed contacts: the budget "${budgetName}" is too small`)
    // Not through `warn`: each body is told once, as it leaves the world, so no message is kept.
    for (const id of module.diverged().map(bodyOf))
      if (id !== undefined) onWarning?.(`Jolt lost the body ${id}: its place is no finite number`)
    const refused = module.refused().map(bodyOf)
    for (const id of refused)
      if (id !== undefined && id !== added)
        onWarning?.(`Jolt refused the shape of the body ${id}`)
    return added !== undefined && refused.includes(added)
  }
  /** Runs the waiting commands once they are many: a game that writes without a step, its world
   *  paused, would have them grow for ever. */
  const runMany = () => void (commands.length > KEPT_WORDS && run(0))
  const joints = createJoints(commands, propOf, poseOf, runMany)
  const queries = createQueries({
    module,
    bodyOf,
    engineOf: (id) => propOf(id).engine,
    flush: () => void (commands.length && run(0)),
  })

  const driver = {
    name: JOLT_DRIVER,
    /** The command words the next step runs: what this package has no page for is written here
     *  (`put`, `OP`), on slots `engineIdOf` gives or, for a body added so, from the last one down. */
    commands,
    module,
    /** The engine id raw words name a body by; its slot is `engineId & BODY_INDEX`. */
    engineIdOf: (id: number) => engines[slotOf(id)],
    serves(body: Body) {
      if (!SERVED.has(body.role))
        return `the web package has no page for the role "${body.role}" yet, only raw command words`
      const { type } = body.shape
      if (type === 'mesh' && body.motion === 'dynamic') return 'a "mesh" is never dynamic'
      if (type === 'heightField' && body.motion !== 'static')
        return 'a "heightField" is static alone'
      if (held.size === budget.bodies) return `its ${budget.bodies} places are taken`
      return true
    },
    add(id: number, body: Body) {
      runMany()
      const before = commands.mark(),
        slot = free.pop() ?? used++
      const generation = ((engines[slot] >>> GENERATION_SHIFT) + 1) % GENERATIONS
      engines[slot] = slot | (generation << GENERATION_SHIFT)
      owners[slot] = id
      asleep[slot] = Number(body.asleep || body.motion === 'static')
      setPlace(slot, body.position, body.rotation)
      states.fill(0, STATE * slot + 7, STATE * slot + STATE)
      held.set(id, { slot, body })
      const built = BUILT.has(body.shape.type)
      try {
        commands.add(engines[slot], body)
        if (body.motion === 'dynamic' && !body.asleep) setSpeed(slot, body.linear, body.angular)
        if (built) module.reserve(commands.length)
      } catch (error) {
        // Jolt read nothing of it: as if never asked, so that the next step runs.
        commands.back(before)
        held.delete(id)
        free.push(slot)
        throw error
      }
      // At once, so that the `add` of a shape Jolt refuses is what fails.
      if (!built) return
      let refused = true
      try {
        refused = run(0, id)
      } finally {
        if (refused) release(id)
      }
      if (!refused) return
      const lack = body.shape.type === 'hull' ? 'volume' : 'triangle of any area'
      throw new RangeError(`Jolt refused the ${body.shape.type}: it has no ${lack}`)
    },
    remove: release,
    step(seconds: number) {
      for (const [id, { position, rotation }] of sent)
        commands.moveKinematic(slotOf(id), position, rotation)
      run(seconds)
      // Jolt writes no place for a kinematic body: it is where it was sent.
      for (const [id, { position, rotation }] of sent) setPlace(slotOf(id), position, rotation)
      sent.clear()
      contacts = newer
      newer = []
    },
    pose: poseOf,
    state(id: number) {
      const slot = slotOf(id),
        field = (at: number, count: number) =>
          Array.from(states.subarray(STATE * slot + at, STATE * slot + at + count))
      return {
        position: field(0, 3),
        rotation: field(3, 4),
        linear: field(7, 3),
        angular: field(10, 3),
        asleep: asleep[slot] === 1,
      }
    },
    setVelocity(id: number, linear: ArrayLike<number>, angular?: ArrayLike<number>) {
      const slot = dynamicSlot('setVelocity', id),
        speed = numbers('linear', linear, 3),
        spin = angular && numbers('angular', angular, 3)
      runMany()
      setSpeed(slot, speed, spin)
    },
    impulse(id: number, impulse: ArrayLike<number>, point?: ArrayLike<number>) {
      const slot = dynamicSlot('impulse', id),
        push = numbers('impulse', impulse, 3),
        at = point && numbers('point', point, 3)
      runMany()
      if (at) commands.impulseAt(slot, push, at)
      else commands.impulse(slot, push)
    },
    teleport(id: number, position: ArrayLike<number>, rotation: ArrayLike<number>) {
      const slot = slotOf(id),
        place = numbers('position', position, 3),
        turn = unit('rotation', rotation, 4)
      runMany()
      sent.delete(id)
      commands.teleport(slot, place, turn)
      setPlace(slot, place, turn)
    },
    /** Sends a kinematic body to a place, which it reaches as the next step ends, pushing what is in
     *  its way; no `rotation` keeps its turn. It then stays there. */
    moveTo(id: number, position: ArrayLike<number>, rotation?: ArrayLike<number>) {
      const { body } = propOf(id)
      if (body.motion !== 'kinematic')
        throw new Error(`moveTo: a ${body.motion} body is not kinematic`)
      sent.set(id, {
        position: numbers('position', position, 3),
        rotation: unit('rotation', rotation ?? poseOf(id).rotation, 4),
      })
    },
    /** The bodies that began or ceased to touch in the last step, where one of the two asked for its
     *  contacts. One that falls asleep leaves what it touches, and enters again as it wakes. */
    contacts: (): readonly Contact[] => contacts,
    ...queries,
    ...{ addJoint: joints.addJoint, removeJoint: joints.removeJoint, setMotor: joints.setMotor },
    /** The module's memory goes with the last reference to the driver. */
    dispose: () => held.clear(),
  }
  return driver satisfies Driver
}
