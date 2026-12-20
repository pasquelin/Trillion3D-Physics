// Scene queries: rays, swept shapes and overlaps.
import test from 'node:test'
import assert from 'node:assert/strict'
import { OP, SHAPE } from '../src/jolt/index.ts'
import { box, ground, near, nearAll, open, sphere } from './jolt.fixture.ts'

test('a ray meets the first body on its way, where and along which normal', async () => {
  const world = await open(),
    floor = ground(world),
    ball = world.add({ shape: sphere(0.5), position: [0, 2, 0] })
  // Both were added since the last step.
  const hit = world.castRay([0, 10, 0], [0, -20, 0])!
  assert.equal(hit.id, ball)
  near(hit.fraction, 0.375, 1e-4)
  nearAll(hit.point, [0, 2.5, 0], 1e-3)
  nearAll(hit.normal, [0, 1, 0], 1e-3)
  assert.equal(world.castRay([0, 10, 0], [0, -20, 0], { ignore: ball })?.id, floor)
  assert.equal(world.castRay([0, 10, 0], [0, -5, 0]), undefined)
  world.teleport(ball, [9, 2, 0])
  assert.equal(world.castRay([0, 10, 0], [0, -20, 0])?.id, floor)
})

test('a swept shape stops where it touches, and a shape finds what it overlaps', async () => {
  const world = await open(),
    floor = ground(world),
    [one, two] = [-0.7, 0.7].map((x) =>
      world.add({ shape: box(0.5, 0.5, 0.5), position: [x, 0.5, 0] }),
    )
  const hit = world.castShape({ type: 'sphere', radius: 0.5 }, [5, 9, 0], [0, -10, 0])!
  assert.equal(hit.id, floor)
  near(hit.fraction, 0.85, 1e-3)
  nearAll(hit.normal, [0, 1, 0], 1e-3)
  const long = { type: 'box', halfExtents: [2, 0.1, 0.1] } as const
  const overlapped = (...more: [number[]?, object?]) =>
    world.overlap(long, [0, 0.5, 0], ...more).sort((a, b) => a - b)
  assert.deepEqual(overlapped(), [one, two])
  assert.deepEqual(overlapped([0, 0, 0, 1], { ignore: one }), [two])
  // Turned along z, it goes between them.
  assert.deepEqual(overlapped([0, 1, 0, 1]), [])
  const capsule = { type: 'capsule', halfHeight: 0.5, radius: 0.2 } as const
  assert.deepEqual(world.overlap(capsule, [5, 0.6, 0]), [floor])
})

test('a query meets the channels it names; sensors only so, and debris never', async () => {
  const world = await open(),
    sensor = world.add({ motion: 'static', sensor: true, shape: sphere(1), position: [0, 6, 0] }),
    team = world.add({ shape: sphere(1), position: [0, 3, 0], filter: { channel: 20 } }),
    floor = ground(world)
  world.add({ role: 'debris', shape: sphere(1), position: [0, 9, 0] })
  const down = (channels?: number[]) =>
    world.castRay([0, 20, 0], [0, -40, 0], { ...(channels && { channels }) })?.id
  assert.deepEqual([down(), down([0]), down([8]), down([])], [team, floor, sensor, undefined])
  assert.deepEqual(
    world.overlap({ type: 'sphere', radius: 9 }, [0, 5, 0]).sort(),
    [team, floor].sort(),
  )
})

test('a query that makes no sense is refused', async () => {
  const world = await open(),
    up = [0, 1, 0]
  assert.throws(() => world.castRay([0, 0, 0], [0, 0, 0]), /travel is all zeros/)
  assert.throws(() => world.castRay([0, NaN, 0], up), /origin is not 3 finite numbers/)
  assert.throws(() => world.castRay([0, 0, 0], up, { ignore: 7 }), /no prop has the id 7/)
  assert.throws(() => world.castRay([0, 0, 0], up, { channels: [99] }), /99 is no channel/)
  const cylinder = { type: 'cylinder', halfHeight: 1, radius: 1 } as never
  assert.throws(() => world.castShape(cylinder, [0, 0, 0], up), /not a "cylinder"/)
  assert.throws(() => world.overlap({ type: 'sphere', radius: 0 }, up), /radius is 0/)
})

test('a query gives no id to a body that raw command words added', async () => {
  const world = await open({ bodies: 8 })
  // A static ball of radius 1, under the module's own filter of still ground.
  const { commands } = world.jolt
  commands.put(
    [OP.add, 7, 0, 0, SHAPE.sphere, 0],
    [0, 5, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 0.5, 0, 1, 0, 0],
  )
  commands.put([0, 0], [47, 0, 0, 0, 1, 1, 1])
  const hit = world.castRay([0, 9, 0], [0, -9, 0])!
  assert.equal(hit.id, undefined)
  near(hit.point[1], 6)
  assert.deepEqual(world.overlap({ type: 'sphere', radius: 2 }, [0, 5, 0]), [])
})
