// Kinematic bodies, the shapes made of points or parts, and what a static body refuses.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Shape } from '../src/index.ts'
import { box, ground, near, nearAll, open, sphere, steps } from './jolt.fixture.ts'

const CUBE = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].flatMap((z) => [x, y, z])))
const TURN = [0, Math.SQRT1_2, 0, Math.SQRT1_2]

test('a kinematic body reaches its target in one step, and stays there', async () => {
  const world = await open(),
    platform = world.add({ motion: 'kinematic', shape: box(1, 0.5, 2), position: [0, 0, 0] })
  steps(world, 30)
  nearAll(world.pose(platform).position, [0, 0, 0], 1e-6)
  world.moveTo(platform, [0, 0, 3], TURN)
  nearAll(world.pose(platform).position, [0, 0, 0], 1e-6)
  for (const count of [1, 10]) {
    steps(world, count)
    nearAll(world.pose(platform).position, [0, 0, 3], 1e-6)
    nearAll(world.pose(platform).rotation, TURN, 1e-6)
    // Where Jolt has it too: turned, its long side is along x.
    near(world.castRay([1.8, 5, 3], [0, -10, 0])!.point[1], 0.5, 1e-3)
    assert.equal(world.castRay([0, 5, 4.5], [0, -10, 0]), undefined)
  }
})

test('a kinematic body carries what stands on it and pushes what is in its way', async () => {
  const world = await open()
  ground(world)
  const lift = world.add({ motion: 'kinematic', shape: box(1, 0.1, 1), position: [0, 0.1, 0] }),
    load = world.add({ shape: box(0.3, 0.3, 0.3), position: [0, 0.5, 0] }),
    wall = world.add({ motion: 'kinematic', shape: box(0.1, 1, 1), position: [5, 1, 0] }),
    pushed = world.add({ shape: sphere(0.3), position: [5.5, 0.3, 0] })
  for (let k = 1; k <= 120; k++) {
    world.moveTo(lift, [0, 0.1 + k / 60, 0])
    world.moveTo(wall, [5 + k / 60, 1, 0])
    world.step()
  }
  near(world.pose(load).position[1], 2.5, 0.05)
  assert.ok(world.pose(pushed).position[0] >= 7.35)
})

test('a teleport ends a move, and a body removed is moved no more', async () => {
  const world = await open(),
    [one, two] = [0, 5].map((x) =>
      world.add({ motion: 'kinematic', shape: sphere(0.5), position: [x, 0, 0] }),
    )
  world.moveTo(one, [0, 9, 0])
  world.teleport(one, [0, 3, 0])
  world.moveTo(two, [5, 9, 0])
  world.remove(two)
  steps(world, 5)
  nearAll(world.pose(one).position, [0, 3, 0], 1e-6)
  near(world.castRay([0, 9, 0], [0, -9, 0])!.point[1], 3.5, 1e-3)
  assert.equal(world.castRay([5, 20, 0], [0, -30, 0]), undefined)
})

test('a body takes only the moves its motion has', async () => {
  const world = await open(),
    floor = ground(world),
    platform = world.add({ motion: 'kinematic', shape: sphere(1), position: [0, 5, 0] }),
    ball = world.add({ shape: sphere(1), position: [0, 9, 0] }),
    debris = world.add({ role: 'debris', shape: sphere(1), position: [0, 9, 0] })
  for (const [id, motion] of [
    [floor, 'static'],
    [platform, 'kinematic'],
  ] as const) {
    const refusal = (act: string) => new RegExp(`${act}: a ${motion} body takes no speed`)
    assert.throws(() => world.setVelocity(id, [1, 0, 0]), refusal('setVelocity'))
    assert.throws(() => world.impulse(id, [1, 0, 0]), refusal('impulse'))
  }
  assert.throws(() => world.moveTo(floor, [0, 0, 0]), /moveTo: a static body is not kinematic/)
  assert.throws(() => world.moveTo(ball, [0, 0, 0]), /moveTo: a dynamic body is not kinematic/)
  assert.throws(() => world.moveTo(debris, [0, 0, 0]), /no prop has the id/)
  assert.throws(() => world.moveTo(platform, [0, NaN, 0]), /position is not 3 finite numbers/)
  assert.throws(() => world.setVelocity(ball, [0, NaN, 0]), /linear is not 3 finite numbers/)
  assert.throws(() => world.impulse(ball, [0, 0]), /impulse is not 3 finite numbers/)
  assert.throws(() => world.teleport(ball, [0, 0, 0], [0, 0, 0, 0]), /rotation is all zeros/)
  steps(world, 1)
})

test('a cylinder, a hull and a compound fall and rest on the ground', async () => {
  const world = await open()
  ground(world)
  // Two feet a metre high bear a plate: the body's own place is between the feet's tops.
  const table: Shape = {
    type: 'compound',
    parts: [
      { shape: { type: 'box', halfExtents: [1, 0.1, 1] }, position: [0, 0.1, 0] },
      { shape: { type: 'cylinder', halfHeight: 0.5, radius: 0.2 }, position: [-0.8, -0.5, 0] },
      { shape: { type: 'box', halfExtents: [0.2, 0.5, 0.9] }, position: [0.8, -0.5, 0] },
    ],
  }
  const shapes: [Shape, number][] = [
    [{ type: 'cylinder', halfHeight: 0.5, radius: 0.4 }, 0.5],
    [{ type: 'hull', points: CUBE.map((value) => value / 2) }, 0.5],
    [table, 1],
  ]
  const ids = shapes.map(([shape], k) => world.add({ shape, position: [4 * k, 1.5, 0] }))
  steps(world, 180)
  shapes.forEach(([, height], k) => near(world.pose(ids[k]).position[1], height))
})

test('a hull of no volume is refused; a mesh may be kinematic, a height field may not', async () => {
  const world = await open(),
    line: Shape = { type: 'hull', points: [0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0] }
  assert.throws(() => world.add({ shape: line, position: [0, 0, 0] }), /Jolt refused the hull/)
  const mesh: Shape = {
    ...{ type: 'mesh', indices: [0, 1, 2, 0, 2, 3] },
    positions: [-5, 0, -5, -5, 0, 5, 5, 0, 5, 5, 0, -5],
  }
  const floor = world.add({ motion: 'kinematic', shape: mesh, position: [0, 0, 0] }),
    ball = world.add({ shape: sphere(0.3), position: [0.5, 0.3, 0.2] })
  for (let k = 1; k <= 60; k++) {
    world.moveTo(floor, [0, k / 60, 0])
    world.step()
  }
  near(world.pose(ball).position[1], 1.3, 0.05)
  const field: Shape = {
    type: 'heightField',
    samples: 3,
    scale: [1, 1, 1],
    heights: Array(9).fill(0),
  }
  assert.throws(
    () => world.add({ motion: 'kinematic', shape: field, position: [0, 0, 0] }),
    /"heightField" is static alone/,
  )
  // A flat field is ground; one of no width, or turned inside out, lets bodies through.
  const scaled = (scale: number[]) => () =>
    world.add({ motion: 'static', shape: { ...field, scale }, position: [0, -9, 0] })
  for (const scale of [
    [0, 1, 1],
    [1, 1, 0],
    [-1, 1, 1],
    [1, -1, 1],
  ])
    assert.throws(scaled(scale), /in scale/)
  assert.throws(
    () => world.add({ shape: { ...field, samples: 2 }, motion: 'static', position: [0, 0, 0] }),
    /samples/,
  )
  assert.doesNotThrow(scaled([1, 0, 1]))
})

test('fast debris do not pass through a floor of triangles, which has no thickness', async () => {
  const world = await open()
  const floor: Shape = {
    ...{ type: 'mesh', indices: [0, 1, 2, 0, 2, 3] },
    positions: [-20, 0, -20, -20, 0, 20, 20, 0, 20, 20, 0, -20],
  }
  world.add({ motion: 'static', shape: floor, position: [0, 0, 0] })
  // Sticks whose fall crosses a whole thickness in one step, each from its own height.
  const sticks = Array.from({ length: 60 }, (_, k) =>
    world.add({
      ...{ role: 'debris', shape: box(0.05, 0.05, 0.25) },
      ...{
        position: [(k % 10) * 2 - 9, 4 + k * 0.037, Math.floor(k / 10) * 2 - 5],
        linear: [0, -8, 0],
      },
    }),
  )
  steps(world, 300)
  const under = sticks.filter((id) => world.pose(id).position[1] < -0.1)
  assert.equal(under.length, 0, `${under.length} of 60 fell through`)
})
