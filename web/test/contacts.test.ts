// Contacts, sensors and collision filters.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fakeDevice } from '../../drivers/debris-gpu/fakeDevice.fixture.ts'
import { CHANNEL, type Contact, type Fallback } from '../src/index.ts'
import { box, ground, near, open, sphere, steps, type World } from './jolt.fixture.ts'

/** The contacts of `count` steps, each step's after the last. */
function heard(world: World, count: number) {
  const all: Contact[] = []
  for (let k = 0; k < count; k++) {
    world.step()
    all.push(...world.contacts())
  }
  return all
}
const kinds = (contacts: readonly Contact[]) => contacts.map(({ type, a, b }) => [type, a, b])

test('a body that asks hears who it touches, how hard and where, and when it ends', async () => {
  const world = await open(),
    floor = ground(world),
    ball = world.add({
      shape: sphere(0.5),
      position: [1, 2, 0],
      mass: 2,
      contacts: true,
      restitution: 0,
    })
  world.add({ shape: sphere(0.5), position: [5, 2, 0] })
  const [enter, ...rest] = heard(world, 60)
  assert.ok(enter.type === 'enter')
  assert.deepEqual([enter.a, enter.b, enter.passes, rest.length], [floor, ball, false, 0])
  // It lands at about 5.4 m/s.
  assert.ok(enter.impulse > 8 && enter.impulse < 18, `${enter.impulse}`)
  near(enter.point[0], 1)
  near(enter.point[1], 0)
  world.setVelocity(ball, [0, 5, 0])
  assert.deepEqual(kinds(heard(world, 10)), [['leave', floor, ball]])
})

test('a body removed leaves what it touched, told at the next step even after a query', async () => {
  const world = await open(),
    floor = ground(world),
    ball = world.add({ shape: sphere(0.5), position: [0, 0.5, 0], contacts: true })
  assert.equal(heard(world, 5).length, 1)
  world.remove(ball)
  const next = world.add({ shape: sphere(0.5), position: [0, 9, 0], contacts: true })
  assert.equal(world.castRay([0, 20, 0], [0, -30, 0])?.id, next)
  assert.deepEqual(kinds(heard(world, 1)), [['leave', floor, ball]])
  assert.deepEqual(heard(world, 1), [])
})

test('a body that falls asleep leaves what it touches, and enters again as it wakes', async () => {
  const world = await open(),
    floor = ground(world),
    crate = world.add({ shape: box(0.5, 0.5, 0.5), position: [0, 0.5, 0], contacts: true })
  assert.deepEqual(kinds(heard(world, 120)), [
    ['enter', floor, crate],
    ['leave', floor, crate],
  ])
  assert.ok(world.jolt.state(crate).asleep)
  world.impulse(crate, [10, 0, 0])
  assert.deepEqual(kinds(heard(world, 2)), [['enter', floor, crate]])
})

test('a sensor tells what goes through it, dynamic or kinematic, and stops nothing', async () => {
  const world = await open({ gravity: [0, 0, 0] }),
    zone = world.add({ motion: 'static', sensor: true, shape: box(1, 1, 1), position: [0, 0, 0] })
  const ball = world.add({ shape: sphere(0.2), position: [-3, 0, 0], damping: [0, 0] }),
    door = world.add({ motion: 'kinematic', shape: sphere(0.2), position: [0, 0.7, -3] })
  world.setVelocity(ball, [6, 0, 0])
  const told: Contact[] = []
  for (let k = 1; k <= 60; k++) {
    world.moveTo(door, [0, 0.7, -3 + k / 10])
    told.push(...heard(world, 1))
  }
  for (const id of [ball, door])
    assert.deepEqual(kinds(told.filter(({ b }) => b === id)), [
      ['enter', zone, id],
      ['leave', zone, id],
    ])
  assert.ok(told.every((one) => one.type === 'leave' || (one.passes && one.impulse === 0)))
  near(world.pose(ball).position[0], 3)
})

test('bodies stop on the channels both stop, and report those they sense', async () => {
  const world = await open()
  ground(world)
  const [GHOST, TEAM] = [20, 21]
  const drop = (x: number, filter: { channel: number; stops?: number[]; senses?: number[] }) =>
    world.add({ shape: sphere(0.3), position: [x, 3, 0], filter, contacts: true })
  const crate = (x: number) => world.add({ shape: box(1, 0.5, 1), position: [x, 0.5, 0] })
  const crates = [0, 5, 10].map(crate)
  const through = drop(0, { channel: GHOST, stops: [CHANNEL.static] }),
    sensing = drop(5, { channel: GHOST, senses: [CHANNEL.moving] }),
    stopped = drop(10, { channel: TEAM })
  const told = kinds(heard(world, 150).filter(({ type }) => type === 'enter'))
  near(world.pose(through).position[1], 0.3)
  near(world.pose(sensing).position[1], 0.3)
  near(world.pose(stopped).position[1], 1.3)
  const met = (a: number, b: number) => told.some(([, x, y]) => x === a && y === b)
  assert.deepEqual([met(crates[0], through), met(crates[1], sensing)], [false, true])
})

test('debris that ask for contacts or a sweep go to Jolt; the others tell no contact', async () => {
  const gpu = fakeDevice(),
    told: Fallback[] = []
  const world = await open({
    ...{ gpu: gpu.device, debris: 8 },
    onFallback: (fallback) => told.push(fallback),
  })
  const floor = world.add({
    ...{
      motion: 'static',
      shape: box(9, 1, 9),
      position: [0, -1, 0],
      contacts: true,
      restitution: 0,
    },
  })
  const piece = {
    role: 'debris',
    shape: sphere(0.2),
    position: [0, 0.5, 0],
    restitution: 0,
  } as const
  const silent = world.add(piece),
    telling = world.add({ ...piece, contacts: true })
  assert.deepEqual(
    [world.gpuDebris?.slotOf(silent), world.gpuDebris?.slotOf(telling)],
    [0, undefined],
  )
  const swept = world.add({ ...piece, position: [5, 9, 0], continuous: true })
  assert.equal(world.gpuDebris?.slotOf(swept), undefined)
  assert.deepEqual(
    told.map(({ reason }) => reason),
    ['it tells no contact', 'it sweeps no body along its move'],
  )
  assert.deepEqual(kinds(heard(world, 30)), [['enter', floor, telling]])
  // Without a GPU, the silent one is as silent.
  const alone = await open()
  ground(alone)
  alone.add(piece)
  alone.add({ motion: 'static', contacts: true, shape: box(1, 0.1, 1), position: [0, 0, 0] })
  assert.deepEqual(heard(alone, 60), [])
})

test('a static body debris pass through does not stop the GPU driver, nor debris in Jolt', async () => {
  const gpu = fakeDevice(),
    told: Fallback[] = [],
    onFallback = (fallback: Fallback) => told.push(fallback)
  const world = await open({ gpu: gpu.device, debris: 8, onFallback })
  const pass = { motion: 'static', shape: sphere(1), position: [0, 2, 0] } as const
  const piece = { role: 'debris', shape: sphere(0.2), position: [0, 5, 0] } as const
  const id = world.add(piece)
  world.add({ ...pass, sensor: true })
  world.add({ ...pass, filter: { channel: 20 } })
  steps(world, 2)
  assert.deepEqual([world.gpuDebris?.slotOf(id), told.length], [0, 0])
  const alone = await open()
  ground(alone)
  alone.add({ ...pass, sensor: true })
  alone.add({ ...pass, filter: { channel: 20 } })
  const fallen = alone.add(piece)
  steps(alone, 120)
  near(alone.pose(fallen).position[1], 0.2)
})
