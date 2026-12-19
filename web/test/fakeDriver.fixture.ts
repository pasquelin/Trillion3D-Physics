import type { Body } from '../src/body.ts'
import type { Driver } from '../src/driver.ts'

/** A driver that moves nothing and notes what it is asked. */
export function fakeDriver(name: string, serves: Driver['serves'] = () => true) {
  const bodies = new Map<number, Body>()
  let reason: string | undefined
  const of = (id: number) => {
    const body = bodies.get(id)
    if (!body) throw new RangeError(`${name} holds no body ${id}`)
    return body
  }
  const driver = {
    ...{ name, serves, bodies, steps: 0, disposed: false },
    stop: (why: string) => void (reason = why),
    stopped: () => reason,
    add: (id: number, body: Body) => void bodies.set(id, body),
    remove(id: number) {
      of(id)
      bodies.delete(id)
    },
    step: () => void driver.steps++,
    pose: (id: number) => ({
      position: [...Array.from(of(id).position)] as [number, number, number],
      rotation: [0, 0, 0, 1] as [number, number, number, number],
      exact: false,
    }),
    state: (id: number) => ({ ...of(id), position: [1, 2, 3], linear: [4, 5, 6] }),
    dispose: () => void (driver.disposed = true),
  }
  return driver satisfies Driver
}
