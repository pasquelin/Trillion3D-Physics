// The bodies of one world, each in the driver its role routes it to: the one place that knows
// several drivers. A body is routed as it is added, and again when its driver stops.
import { bodyFrom, type Body, type BodyOptions } from './body.ts'
import { from as above, numbers, unit } from './check.ts'
import type { Driver, Pose } from './driver.ts'
import { ROLES, type RoleEntry } from './roles.ts'
import { route, UnservedRoleError } from './router.ts'

/** What the game is told, once a reason, when bodies do not go to the driver their role prefers. */
export type Fallback = {
  /** The driver left out, and why. */
  driver: string
  reason: string
  /** The bodies that were in it and went on in another, from their last state known. */
  moved: number[]
  /** Those no other driver could take: they are gone. */
  dropped: number[]
}

export type WorldOptions = {
  drivers: readonly Driver[]
  /** Why each driver that is not there is missing, by its name. */
  missing?: Readonly<Record<string, string>>
  roles?: Readonly<Record<string, RoleEntry>>
  onFallback?: (fallback: Fallback) => void
}

export type World = ReturnType<typeof createWorld>

export function createWorld(options: WorldOptions) {
  const { drivers, missing = {}, onFallback } = options,
    roles: Readonly<Record<string, RoleEntry>> = options.roles ?? ROLES
  const held = new Map<number, { body: Body; driver: Driver }>(),
    told = new Set<string>()
  let last = 0

  const tell = (driver: string, reason: string, moved: number[] = [], dropped: number[] = []) => {
    const key = `${driver}: ${reason}`
    if (told.has(key) && !moved.length && !dropped.length) return
    told.add(key)
    onFallback?.({ driver, reason, moved, dropped })
  }

  /** The driver that takes `body`; the game is told of each its role prefers to it. */
  function driverFor(body: Body) {
    const refused: Record<string, string> = {},
      ready: string[] = []
    for (const name of roles[body.role].drivers) {
      const driver = drivers.find((one) => one.name === name)
      const answer = driver
        ? (driver.stopped?.() ?? driver.serves(body))
        : (missing[name] ?? 'it is not on this host')
      if (answer === true) ready.push(name)
      else refused[name] = answer
    }
    const name = route(body.role, ready, roles)
    if (!name) throw new UnservedRoleError(body.role, refused)
    for (const preferred of roles[body.role].drivers) {
      if (preferred === name) break
      tell(preferred, refused[preferred])
    }
    return drivers.find((driver) => driver.name === name)!
  }

  /** Takes every body out of a driver that stopped, and adds it to the next of its role. */
  function leave(from: Driver, reason: string) {
    const moved: number[] = [],
      dropped: number[] = []
    // Told once, at the end and with the bodies, not by the first that finds the driver stopped.
    told.add(`${from.name}: ${reason}`)
    for (const [id, entry] of held) {
      if (entry.driver !== from) continue
      const body = { ...entry.body, ...from.state(id) }
      from.remove(id)
      try {
        const driver = driverFor(body)
        driver.add(id, body)
        held.set(id, { body, driver })
        moved.push(id)
      } catch (error) {
        if (!(error instanceof UnservedRoleError)) throw error
        held.delete(id)
        dropped.push(id)
      }
    }
    if (moved.length || dropped.length) tell(from.name, reason, moved, dropped)
  }

  const entryOf = (id: number) => {
    const entry = held.get(id)
    if (!entry) throw new RangeError(`no body has the id ${id}`)
    return entry
  }

  /** The act `name` of the driver of body `id`, refused where the body takes none. */
  function act<K extends 'setVelocity' | 'impulse' | 'teleport'>(id: number, name: K) {
    const entry = entryOf(id),
      { body, driver } = entry,
      call = driver[name]
    // On every driver alike: a game written on a host without a GPU runs the same on one with it.
    if (body.meets === 'static' || !call)
      throw new Error(`${name}: a "${body.role}" body moves by itself once added`)
    return { entry, call: call.bind(driver) as NonNullable<Driver[K]> }
  }

  return {
    /** Adds a body and answers its id, never given again. Throws an `UnservedRoleError` where no
     *  driver takes it. */
    add(asked: BodyOptions<string>) {
      const body = bodyFrom(asked, roles),
        driver = driverFor(body),
        id = last + 1
      driver.add(id, body)
      last = id
      held.set(id, { body, driver })
      if (body.motion === 'static') for (const other of drivers) other.addStatic?.(id, body)
      return id
    },
    remove(id: number) {
      const { body, driver } = entryOf(id)
      driver.remove(id)
      held.delete(id)
      if (body.motion === 'static') for (const other of drivers) other.removeStatic?.(id)
    },
    /** One fixed step of every driver. A driver on the host's GPU records its own in `encoder`, where
     *  one is given: the host submits it, then calls `submitted`. */
    step(seconds: number, encoder?: GPUCommandEncoder) {
      above('seconds', seconds, 0, true)
      for (const driver of drivers) {
        const reason = driver.stopped?.()
        if (reason) leave(driver, reason)
      }
      for (const driver of drivers) if (!driver.stopped?.()) driver.step(seconds, encoder)
    },
    /** Tells the drivers that the host submitted the encoder it gave `step`. */
    submitted() {
      for (const driver of drivers) driver.submitted?.()
    },
    pose: (id: number): Pose => entryOf(id).driver.pose(id),
    /** Sets a body's speed, m/s, and its spin, rad/s, where one is given. */
    setVelocity(id: number, linear: ArrayLike<number>, angular?: ArrayLike<number>) {
      act(id, 'setVelocity').call(id, linear, angular)
    },
    /** Adds an impulse, N·s, at the body's centre of mass, or at a world `point`. */
    impulse(id: number, impulse: ArrayLike<number>, point?: ArrayLike<number>) {
      act(id, 'impulse').call(id, impulse, point)
    },
    /** Puts a body elsewhere at once, its speed kept. */
    teleport(id: number, position: ArrayLike<number>, rotation?: ArrayLike<number>) {
      const { entry, call } = act(id, 'teleport'),
        { body, driver } = entry,
        // Once for all: the drivers then hold the same place, and none the game's own array.
        place = numbers('position', position, 3),
        turn = unit('rotation', rotation ?? driver.pose(id).rotation, 4)
      call(id, place, turn)
      if (body.motion !== 'static') return
      const there = { ...body, position: place, rotation: turn }
      entry.body = there
      for (const other of drivers) {
        other.removeStatic?.(id)
        other.addStatic?.(id, there)
      }
    },
    dispose() {
      for (const driver of drivers) driver.dispose()
      held.clear()
    },
  }
}
