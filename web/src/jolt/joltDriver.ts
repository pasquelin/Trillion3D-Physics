// Rigid bodies in Jolt Physics, as a driver: a body is a slot of the module, its commands wait for
// the next step, and its place is the last the module wrote.
import type { Body } from '../body.ts'
import type { Driver, Pose } from '../driver.ts'
import { GRAVITY, PENETRATION_SLOP, RESTITUTION_THRESHOLD, STEP } from '../settings.ts'
import { CommandWriter } from './commands.ts'
import { ASLEEP_BIT, BODY_INDEX, GENERATION_SHIFT, GENERATIONS, POSE_WORDS } from './layout.ts'
import { DEFAULT_BUDGET, openJolt, type JoltBudget } from './module.ts'

export const JOLT_DRIVER = 'jolt'

/** The roles this package writes the commands of. */
const SERVED = new Set(['prop', 'debris'])
/** Numbers of a body's state: its record without the first word. */
const STATE = POSE_WORDS - 1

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
  const budget = { ...DEFAULT_BUDGET, ...asked }
  const module = await openJolt(wasm, budget, {
    step: STEP,
    restitutionThreshold: RESTITUTION_THRESHOLD,
    penetrationSlop: PENETRATION_SLOP,
  })
  const commands = new CommandWriter(),
    slots = new Map<number, number>(),
    /** Each slot's engine id, its body's id, its last state and whether it sleeps. */
    engines = new Uint32Array(budget.bodies),
    owners = new Float64Array(budget.bodies),
    states = new Float32Array(STATE * budget.bodies),
    asleep = new Uint8Array(budget.bodies),
    free: number[] = [],
    warned = new Set<string>()
  let used = 0
  commands.gravity(gravity)

  const slotOf = (id: number) => {
    const slot = slots.get(id)
    if (slot === undefined) throw new RangeError(`Jolt holds no body of id ${id}`)
    return slot
  }
  const warn = (message: string) => {
    if (warned.has(message)) return
    warned.add(message)
    onWarning?.(message)
  }
  function release(id: number) {
    const slot = slotOf(id)
    slots.delete(id)
    free.push(slot)
    commands.remove(slot)
  }
  /** Runs the commands, then a step of `seconds`, or none for 0, and takes in what it wrote. */
  function run(seconds: number) {
    const words = module.step(commands.take(), seconds),
      floats = new Float32Array(words.buffer, words.byteOffset, words.length)
    for (let at = 0; at < words.length; at += POSE_WORDS) {
      const engine = (words[at] & ~ASLEEP_BIT) >>> 0,
        slot = engine & BODY_INDEX
      // A body the game wrote in raw words is none of these.
      if (engines[slot] !== engine) continue
      states.set(floats.subarray(at + 1, at + POSE_WORDS), STATE * slot)
      asleep[slot] = words[at] >>> 31
    }
    for (const budgetName of module.overflow())
      warn(`Jolt missed contacts: the budget "${budgetName}" is too small`)
    for (const engine of module.diverged())
      if (engines[engine & BODY_INDEX] === engine)
        warn(`Jolt lost the body ${owners[engine & BODY_INDEX]}: its place is no finite number`)
    return module
      .refused()
      .filter((engine) => engines[engine & BODY_INDEX] === engine)
      .map((engine) => owners[engine & BODY_INDEX])
  }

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
      if (body.motion === 'dynamic' && (type === 'mesh' || type === 'heightField'))
        return `a "${type}" is static, never dynamic`
      if (slots.size === budget.bodies) return `its ${budget.bodies} places are taken`
      return true
    },
    add(id: number, body: Body) {
      const slot = free.pop() ?? used++
      const generation = ((engines[slot] >>> GENERATION_SHIFT) + 1) % GENERATIONS
      engines[slot] = slot | (generation << GENERATION_SHIFT)
      owners[slot] = id
      asleep[slot] = Number(body.asleep || body.motion === 'static')
      states.set(body.position, STATE * slot)
      states.set(body.rotation, STATE * slot + 3)
      slots.set(id, slot)
      commands.add(engines[slot], body)
      if (body.motion === 'dynamic' && !body.asleep)
        driver.setVelocity(id, body.linear, body.angular)
      // Jolt builds a mesh here, and may refuse it: at once, so that its `add` is what fails.
      if (body.shape.type !== 'mesh' && body.shape.type !== 'heightField') return
      if (!run(0).includes(id)) return
      release(id)
      throw new RangeError(`Jolt refused the ${body.shape.type}: it has no triangle of any area`)
    },
    remove: release,
    step(seconds: number) {
      const refused = run(seconds)
      for (const id of refused) warn(`Jolt refused the shape of the body ${id}`)
    },
    pose(id: number): Pose {
      const at = STATE * slotOf(id)
      return {
        position: [states[at], states[at + 1], states[at + 2]],
        rotation: [states[at + 3], states[at + 4], states[at + 5], states[at + 6]],
        exact: true,
      }
    },
    state(id: number) {
      const slot = slotOf(id),
        field = (at: number, count: number) =>
          Array.from(states.subarray(STATE * slot + at, STATE * slot + at + count))
      return {
        ...{ position: field(0, 3), rotation: field(3, 4) },
        ...{ linear: field(7, 3), angular: field(10, 3), asleep: asleep[slot] === 1 },
      }
    },
    setVelocity(id: number, linear: ArrayLike<number>, angular?: ArrayLike<number>) {
      const slot = slotOf(id)
      commands.velocity(slot, linear)
      states.set(linear, STATE * slot + 7)
      if (!angular) return
      commands.angularVelocity(slot, angular)
      states.set(angular, STATE * slot + 10)
    },
    impulse(id: number, impulse: ArrayLike<number>, point?: ArrayLike<number>) {
      if (point) commands.impulseAt(slotOf(id), impulse, point)
      else commands.impulse(slotOf(id), impulse)
    },
    teleport(id: number, position: ArrayLike<number>, rotation: ArrayLike<number>) {
      const slot = slotOf(id)
      commands.teleport(slot, position, rotation)
      states.set(position, STATE * slot)
      states.set(rotation, STATE * slot + 3)
    },
    /** The module's memory goes with the last reference to the driver. */
    dispose: () => slots.clear(),
  }
  return driver satisfies Driver
}
