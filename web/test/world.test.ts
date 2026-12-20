// Routing: the driver of each role on each host, the refusal of a role none serves, and what happens
// to the bodies of a driver that stops.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Body, BodyOptions } from '../src/body.ts'
import { ROLES } from '../src/roles.ts'
import { route, UnservedRoleError } from '../src/router.ts'
import { createWorld, type Fallback } from '../src/world.ts'
import { fakeDriver } from './fakeDriver.fixture.ts'

const ball = (more: Partial<BodyOptions<string>> = {}): BodyOptions<string> => ({
  ...{ shape: { type: 'sphere', radius: 1 }, position: [0, 0, 0] },
  ...more,
})

test('each role goes to the first driver it prefers that is ready', () => {
  const both = ['jolt', 'debris-gpu']
  for (const role of Object.keys(ROLES)) {
    assert.equal(route(role, both), role === 'debris' ? 'debris-gpu' : 'jolt', role)
    assert.equal(route(role, ['jolt']), 'jolt', role)
    assert.equal(route(role, ['debris-gpu']), role === 'debris' ? 'debris-gpu' : undefined, role)
    assert.equal(route(role, []), undefined, role)
  }
})

test('a body without a role is a prop; a role no one wrote is refused', () => {
  const jolt = fakeDriver('jolt'),
    world = createWorld({ drivers: [jolt] })
  const id = world.add(ball())
  assert.equal(jolt.bodies.get(id)?.role, 'prop')
  assert.throws(() => world.add(ball({ role: 'smoke' })), /no role is called "smoke"/)
})

test('a role no driver serves is refused, its name, the drivers and their reasons given', () => {
  const world = createWorld({
    drivers: [fakeDriver('jolt', ({ role }) => `it has no page for ${role}`)],
    missing: { 'debris-gpu': 'no GPU' },
  })
  assert.throws(
    () => world.add(ball({ role: 'debris' })),
    (error) => {
      assert.ok(error instanceof UnservedRoleError)
      assert.equal(error.role, 'debris')
      assert.deepEqual(error.drivers, { 'debris-gpu': 'no GPU', jolt: 'it has no page for debris' })
      assert.match(error.message, /"debris".*debris-gpu: no GPU\. jolt: it has no page/)
      return true
    },
  )
})

test('a driver added later is one name in the table, and the router stays as it is', () => {
  const roles = { ...ROLES, cloth: { drivers: ['neural-cloth', 'jolt'], meets: 'all' } } as const
  const cloth = fakeDriver('neural-cloth'),
    jolt = fakeDriver('jolt'),
    world = createWorld({ drivers: [jolt, cloth], roles })
  const id = world.add(ball({ role: 'cloth' })),
    prop = world.add(ball())
  assert.deepEqual([[...cloth.bodies.keys()], [...jolt.bodies.keys()]], [[id], [prop]])
})

test('a missing driver sends its role to the next, told once and no more', () => {
  const told: Fallback[] = [],
    jolt = fakeDriver('jolt')
  const world = createWorld({
    ...{ drivers: [jolt], missing: { 'debris-gpu': 'no GPU' } },
    onFallback: (fallback) => told.push(fallback),
  })
  world.add(ball())
  assert.equal(told.length, 0)
  for (let k = 0; k < 3; k++) world.add(ball({ role: 'debris' }))
  assert.equal(jolt.bodies.size, 4)
  assert.deepEqual(told, [{ driver: 'debris-gpu', reason: 'no GPU', moved: [], dropped: [] }])
})

test('the bodies of a driver that stops go on in the next from their last state, told once', () => {
  const told: Fallback[] = [],
    gpu = fakeDriver('debris-gpu'),
    jolt = fakeDriver('jolt')
  const world = createWorld({ drivers: [gpu, jolt], onFallback: (fallback) => told.push(fallback) })
  const ids = [0, 1].map(() => world.add(ball({ role: 'debris', friction: 0.2 })))
  world.step(1)
  assert.equal(told.length, 0)
  gpu.stop('lost')
  world.step(1)
  world.step(1)
  assert.deepEqual([gpu.bodies.size, gpu.steps, jolt.steps], [0, 1, 3])
  assert.deepEqual(told, [{ driver: 'debris-gpu', reason: 'lost', moved: ids, dropped: [] }])
  const { position, linear, friction } = jolt.bodies.get(ids[0])!
  assert.deepEqual([position, linear, friction], [[1, 2, 3], [4, 5, 6], 0.2])
  assert.deepEqual(world.pose(ids[1]).position, [1, 2, 3])
  jolt.bodies.delete(ids[0])
  assert.equal(world.add(ball({ role: 'debris' })) > ids[1], true)
  assert.equal(jolt.bodies.size, 2)
})

test('a body no other driver can take when its own stops is dropped, and said so', () => {
  const told: Fallback[] = [],
    gpu = fakeDriver('debris-gpu')
  const world = createWorld({
    drivers: [gpu, fakeDriver('jolt', () => 'full')],
    onFallback: (fallback) => told.push(fallback),
  })
  const id = world.add(ball({ role: 'debris' }))
  gpu.stop('lost')
  world.step(1)
  assert.deepEqual(told, [{ driver: 'debris-gpu', reason: 'lost', moved: [], dropped: [id] }])
  assert.throws(() => world.pose(id), /no body has the id/)
})

test('a step of no time is refused before any driver acts', () => {
  const jolt = fakeDriver('jolt'),
    world = createWorld({ drivers: [jolt] })
  for (const seconds of [0, -1, NaN, Infinity])
    assert.throws(() => world.step(seconds), /seconds is .*, not a number above 0/)
  assert.equal(jolt.steps, 0)
})

test('a static body put elsewhere is told to every driver at a turn of length 1, copied', () => {
  const told: Body[] = [],
    jolt = { ...fakeDriver('jolt'), teleport() {} },
    gpu = { ...fakeDriver('debris-gpu'), addStatic: (_: number, body: Body) => void told.push(body) }
  const world = createWorld({ drivers: [gpu, jolt] }),
    id = world.add(ball({ motion: 'static' })),
    place = [1, 2, 3]
  world.teleport(id, place, [0, 2, 0, 0])
  place[0] = 9
  assert.deepEqual([told[1].position, told[1].rotation], [[1, 2, 3], [0, 1, 0, 0]])
})

test('debris take no push, whatever driver holds them: a game runs the same on every host', () => {
  const jolt = { ...fakeDriver('jolt'), impulse() {} },
    world = createWorld({ drivers: [jolt] })
  const id = world.add(ball({ role: 'debris' })),
    prop = world.add(ball())
  world.impulse(prop, [1, 0, 0])
  assert.throws(() => world.impulse(id, [1, 0, 0]), /"debris" body moves by itself/)
})

test('a body is checked before a driver sees it', () => {
  const world = createWorld({ drivers: [fakeDriver('jolt')] })
  const refused = (more: Partial<BodyOptions<string>>, why: RegExp) =>
    assert.throws(() => world.add(ball(more)), why)
  refused({ position: [0, NaN, 0] }, /position is not 3 finite numbers/)
  refused({ rotation: [0, 0, 0, 0] }, /rotation is all zeros/)
  refused({ shape: { type: 'sphere', radius: -1 } }, /radius is -1/)
  refused(
    { shape: { type: 'mesh', positions: [0, 0, 0], indices: [0, 1, 2] } },
    /no vertex of its 1/,
  )
  refused({ shape: { type: 'hull', points: [0, 0, 0, 1, 0, 0] } }, /4 points or more/)
  refused({ shape: { type: 'compound', parts: [] } }, /no part/)
  const mesh = { type: 'mesh', positions: [0, 0, 0], indices: [0, 0, 0] } as never
  refused({ shape: { type: 'compound', parts: [{ shape: mesh }] } }, /no "mesh" part/)
  refused({ motion: 'floating' as never }, /no motion is called "floating"/)
  for (const motion of ['static', 'kinematic'] as const) {
    refused({ motion, linear: [1, 0, 0] }, new RegExp(`a ${motion} body takes no speed`))
    refused({ role: 'debris', motion }, new RegExp(`a debris body is ${motion}`))
  }
  refused({ role: 'debris', sensor: true }, /takes no sensor and no filter/)
  refused({ role: 'debris', filter: { channel: 20 } }, /takes no sensor and no filter/)
  refused({ filter: { channel: 64 } }, /64 is no channel/)
  refused({ filter: { channel: 20, stops: [-1] } }, /-1 is no channel/)
  refused({ filter: { channel: 0 } }, /channel 0 is the static bodies'/)
})

test('the encoder of the host reaches every driver, and its submit is told to those that wait for it', () => {
  const given: unknown[] = []
  const gpu = {
    ...fakeDriver('debris-gpu'),
    step: (_: number, encoder?: GPUCommandEncoder) => void given.push(encoder),
    submitted: () => void given.push('submitted'),
  }
  const world = createWorld({ drivers: [gpu, fakeDriver('jolt')] }),
    encoder = {} as GPUCommandEncoder
  world.step(1 / 60, encoder)
  world.submitted()
  assert.deepEqual(given, [encoder, 'submitted'])
})
