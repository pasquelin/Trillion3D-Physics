// The facade on the real Jolt module: bodies, roles and what happens when a driver is missing.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fakeDevice } from '../../drivers/debris-gpu/fakeDevice.fixture.ts'
import type { Fallback, Shape } from '../src/index.ts'
import { KEPT_WORDS } from '../src/jolt/commands.ts'
import { BODY_INDEX, OP } from '../src/jolt/index.ts'
import { box, ground, near, open, sphere, steps } from './jolt.fixture.ts'

test('a box, a ball and a capsule fall and rest on a static box, their places exact', async () => {
  const world = await open()
  ground(world)
  const shapes: [Shape, number][] = [
    [box(0.4, 0.4, 0.4), 0.4],
    [sphere(0.3), 0.3],
    [{ type: 'capsule', halfHeight: 0.4, radius: 0.2 }, 0.6],
  ]
  const ids = shapes.map(([shape], k) => world.add({ shape, position: [3 * k, 2, 0] }))
  assert.deepEqual(world.pose(ids[1]), { position: [3, 2, 0], rotation: [0, 0, 0, 1], exact: true })
  steps(world, 180)
  shapes.forEach(([, height], k) => near(world.pose(ids[k]).position[1], height))
})

test('a static mesh bears a ball; a mesh of no area, and one that moves, are refused', async () => {
  const world = await open()
  const mesh: Shape = {
    ...{ type: 'mesh', indices: [0, 1, 2, 0, 2, 3] },
    positions: [-5, 0, -5, -5, 0, 5, 5, 0, 5, 5, 0, -5],
  }
  world.add({ motion: 'static', shape: mesh, position: [0, 1, 0] })
  const ball = world.add({ shape: sphere(0.3), position: [0.5, 3, 0.2] })
  assert.throws(() => world.add({ shape: mesh, position: [0, 0, 0] }), /"mesh" is never dynamic/)
  const flat: Shape = { type: 'mesh', positions: [0, 0, 0, 1, 0, 0, 2, 0, 0], indices: [0, 1, 2] }
  assert.throws(() => world.add({ motion: 'static', shape: flat, position: [0, 0, 0] }), /refused/)
  steps(world, 180)
  near(world.pose(ball).position[1], 1.3)
})

test('a ball rests on a height field and falls through its hole', async () => {
  const world = await open()
  const samples = 8,
    holes = Array.from({ length: 49 }, (_, k) => (k % 7 < 3 ? 1 : 0))
  world.add({
    ...{ motion: 'static', position: [0, 0, 0] },
    shape: {
      ...{ type: 'heightField', samples, scale: [1, 2, 1], holes },
      heights: new Array(samples ** 2).fill(0.5),
    },
  })
  const [held, lost] = [5, 1.5].map((x) => world.add({ shape: sphere(0.2), position: [x, 3, 3.5] }))
  steps(world, 180)
  near(world.pose(held).position[1], 1.2)
  assert.ok(world.pose(lost).position[1] < -5)
})

test('speed, impulse, teleport and removal do what they say', async () => {
  const world = await open({ gravity: [0, 0, 0] })
  const body = { shape: box(0.5, 0.5, 0.5), mass: 2, damping: [0, 0] as const }
  const [thrown, pushed, spun, moved] = [0, 10, 20, 30].map((x) =>
    world.add({ ...body, position: [x, 0, 0] }),
  )
  world.setVelocity(thrown, [0, 3, 0])
  world.impulse(pushed, [0, 4, 0])
  world.impulse(spun, [0, 0, 1], [20, 0.5, 0])
  world.teleport(moved, [30, 7, 0])
  assert.equal(world.pose(moved).position[1], 7)
  steps(world, 60)
  near(world.pose(thrown).position[1], 3)
  near(world.pose(pushed).position[1], 2)
  assert.ok(world.pose(spun).rotation[0] > 0.1)
  near(world.pose(moved).position[1], 7)
  world.remove(thrown)
  assert.throws(() => world.pose(thrown), /no body has the id/)
  const next = world.add({ ...body, position: [0, -9, 0] })
  steps(world, 2)
  near(world.pose(next).position[1], -9)
})

test('what rested on a removed body wakes and falls', async () => {
  const world = await open(),
    floor = ground(world),
    ball = world.add({ shape: sphere(0.3), position: [0, 0.3, 0] })
  steps(world, 120)
  assert.equal(world.jolt.state(ball).asleep, true)
  world.remove(floor)
  steps(world, 60)
  assert.ok(world.pose(ball).position[1] < -1)
})

test('the step is the one asked for', async () => {
  const world = await open(),
    ball = world.add({ shape: sphere(0.3), position: [0, 0, 0], damping: [0, 0] })
  for (let k = 0; k < 120; k++) world.step(1 / 120)
  near(world.pose(ball).position[1], -4.9, 0.1)
})

test('without a GPU, debris run in Jolt, told once, and meet the static world alone', async () => {
  const told: Fallback[] = [],
    world = await open({ onFallback: (fallback) => told.push(fallback) })
  ground(world)
  const prop = world.add({ shape: box(1, 0.5, 1), position: [0, 0.5, 0] })
  const debris = [2, 3].map((y) =>
    world.add({ role: 'debris', shape: sphere(0.2), position: [0, y, 0] }),
  )
  steps(world, 180)
  // Through the prop, and through each other, down to the ground.
  for (const id of debris) near(world.pose(id).position[1], 0.2)
  near(world.pose(prop).position[1], 0.5)
  assert.deepEqual(told, [
    { driver: 'debris-gpu', reason: 'the host gave no GPU device', moved: [], dropped: [] },
  ])
})

test('a device lost in mid-flight: debris go on in Jolt from where they were last read', async () => {
  const gpu = fakeDevice(),
    told: Fallback[] = []
  const world = await open({
    ...{ gpu: gpu.device, debris: 8 },
    onFallback: (fallback) => told.push(fallback),
  })
  ground(world)
  const id = world.add({ role: 'debris', shape: sphere(0.2), position: [0, 5, 0] })
  for (let k = 0; k < 31; k++) {
    world.step()
    await gpu.land()
  }
  assert.deepEqual([world.pose(id).exact, world.pose(id).position], [false, [0, 5, 0]])
  await gpu.lose('driver reset')
  world.step()
  assert.deepEqual(told, [
    {
      driver: 'debris-gpu',
      reason: 'the GPU device was lost: driver reset',
      moved: [id],
      dropped: [],
    },
  ])
  const { position, exact } = world.pose(id)
  // Read last at step 30, half a second into its fall; one step of Jolt since.
  assert.ok(exact)
  near(position[1], 5 - 4.9 * 0.5 ** 2 - 4.9 / 60, 0.1)
  steps(world, 120)
  near(world.pose(id).position[1], 0.2)
})

test('debris stay on the GPU over a static sphere', async () => {
  const gpu = fakeDevice(),
    told: Fallback[] = []
  const world = await open({
    ...{ gpu: gpu.device, debris: 8 },
    onFallback: (fallback) => told.push(fallback),
  })
  const id = world.add({ role: 'debris', shape: sphere(0.2), position: [0, 3, 0] })
  world.add({ motion: 'static', shape: sphere(1), position: [0, 0, 0] })
  steps(world, 10)
  assert.deepEqual([world.gpuDebris?.slotOf(id), told], [0, []])
})

test('a role with no page yet is refused, never run as a box', async () => {
  const world = await open()
  for (const role of ['character', 'ragdoll', 'vehicle', 'wall', 'cloth', 'hair', 'crowd'] as const)
    assert.throws(
      () => world.add({ role, shape: box(1, 1, 1), position: [0, 0, 0] }),
      new RegExp(`No driver serves this "${role}" body\\. jolt: .*only raw command words`),
    )
})

test('raw command words reach the module, beside the bodies of the facade', async () => {
  const world = await open(),
    ball = world.add({ shape: sphere(0.3), position: [0, 0, 0], damping: [0, 0] })
  const slot = world.jolt.engineIdOf(ball) & BODY_INDEX
  world.jolt.commands.put([OP.gravityScale, slot], [0])
  steps(world, 30)
  near(world.pose(ball).position[1], 0)
})

test('more bodies than the budget are refused, and a place freed is taken again', async () => {
  const world = await open({ bodies: 2 })
  const add = () => world.add({ shape: sphere(0.1), position: [0, 0, 0] })
  const [first] = [add(), add()]
  assert.throws(add, /its 2 places are taken/)
  world.remove(first)
  add()
  world.step()
})

test('a shape too large for the memory is refused, and the world goes on without it', async () => {
  const world = await open({ memoryBytes: 32 << 20 }),
    samples = 2600
  const ball = world.add({ shape: sphere(0.3), position: [0, 5, 0] })
  const land: Shape = {
    ...{ type: 'heightField', samples, scale: [1, 1, 1] },
    heights: new Float32Array(samples ** 2),
  }
  // The first of its filter: the ground added next has the same one.
  const add = () => world.add({ motion: 'static', shape: land, position: [0, 0, 0] })
  assert.throws(add, /memoryBytes is too little/)
  ground(world)
  steps(world, 180)
  near(world.pose(ball).position[1], 0.3)
})

test('commands written without a step are run once they are many', async () => {
  const world = await open(),
    ball = world.add({ shape: sphere(0.3), position: [0, 0, 0] })
  let most = 0
  for (let k = 0; k < KEPT_WORDS / 4; k++) {
    world.teleport(ball, [k, 5, 0])
    most = Math.max(most, world.jolt.commands.length)
  }
  assert.ok(most < KEPT_WORDS + 64 && world.jolt.commands.length < most, `${most} words waited`)
  world.step()
  near(world.pose(ball).position[0], KEPT_WORDS / 4 - 1)
})

test('an option left undefined is its default; a gravity of two numbers is refused', async () => {
  const world = await open({ bodies: undefined, bodyPairs: undefined })
  world.add({ shape: sphere(0.3), position: [0, 0, 0] })
  world.step()
  await assert.rejects(open({ gravity: [0, -9.8] }), /gravity is not 3 finite numbers/)
})

test('a body in the place of one that moved begins with no speed', async () => {
  const world = await open(),
    gone = world.add({ shape: sphere(0.3), position: [0, 5, 0], linear: [4, 0, 0] })
  steps(world, 2)
  world.remove(gone)
  const still = world.add({ motion: 'static', shape: sphere(0.3), position: [0, 0, 0] })
  assert.deepEqual(world.jolt.state(still).linear, [0, 0, 0])
})
