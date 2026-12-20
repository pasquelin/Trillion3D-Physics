// The debris driver over a device that runs the shipped program on the processor: what it takes,
// what it says of a body in the air and at rest, and what it never waits for.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import type { Shape } from '../../web/src/body.ts'
import { STEP } from '../../web/src/settings.ts'
import { createDebrisDriver, type DebrisDriver } from './debrisDriver.ts'
import { ball, floor, opened, steps, still } from './driverScene.fixture.ts'
import { fakeDevice } from './fakeDevice.fixture.ts'
import { staticTriangles, type Triangles } from './staticTriangles.ts'
import { staticTree } from './staticWorld.ts'

test('a body is where it started, not exact, until it is read at rest, then exactly there', async () => {
  const world = await opened(),
    { driver, gpu } = world
  driver.addStatic(9, floor)
  driver.add(1, ball())
  await steps(world, 14)
  assert.deepEqual(driver.pose(1), { position: [0, 1, 0], rotation: [0, 0, 0, 1], exact: false })
  await steps(world, 120)
  const { position, exact } = driver.pose(1)
  assert.ok(exact && Math.abs(position[1] - 0.2) < 0.011, `${position}, exact ${exact}`)
  const { dispatches } = gpu.counts
  driver.step(STEP)
  assert.equal(gpu.counts.dispatches, dispatches, 'a world at rest is stepped no more')
})

test('a step never waits for a read, and asks no second one while the first is under way', async () => {
  const { driver, gpu } = await opened()
  driver.add(1, ball())
  for (let k = 0; k < 100; k++) driver.step(STEP)
  assert.deepEqual([gpu.counts.dispatches, gpu.counts.reads], [100, 1])
})

test('a read asked before a body took the place of another says nothing of it', async () => {
  const world = await opened(),
    { driver, gpu } = world
  driver.addStatic(9, floor)
  driver.add(1, ball({ position: [0, 0.2, 0] }))
  for (let k = 0; k < 45; k++) driver.step(STEP)
  driver.remove(1)
  driver.add(2, ball({ position: [1, 1, 0] }))
  assert.equal(driver.slotOf(2), 0)
  await gpu.land()
  assert.deepEqual(driver.state(2).position, [1, 1, 0])
})

test('debris whose ground is taken away fall again, and those still borne sleep again', async () => {
  const world = await opened(),
    { driver } = world
  const block: Shape = { type: 'box', halfExtents: [1, 1, 1] }
  driver.addStatic(8, still(block, [0, -1, 0]))
  driver.addStatic(9, still(block, [4, -1, 0]))
  driver.add(1, ball({ position: [0, 0.2, 0] }))
  driver.add(2, ball({ position: [4, 0.2, 0] }))
  await steps(world, 60)
  assert.deepEqual([driver.pose(1).exact, driver.pose(2).exact], [true, true])
  driver.removeStatic(8)
  await steps(world, 60)
  assert.deepEqual([driver.pose(1).exact, driver.pose(2).exact], [false, true])
  assert.ok(driver.state(1).position[1] < -1)
})

test('debris whose ground is taken away fall though a wall still touches them', async () => {
  const world = await opened(),
    { driver } = world
  driver.addStatic(8, floor)
  driver.addStatic(9, still({ type: 'box', halfExtents: [1, 5, 1] }, [1.205, 0, 0]))
  driver.add(1, ball({ position: [0, 0.2, 0] }))
  await steps(world, 60)
  assert.equal(driver.pose(1).exact, true)
  driver.removeStatic(8)
  await steps(world, 60)
  assert.ok(driver.state(1).position[1] < -1, `${driver.state(1).position}`)
})

test('ground taken away between a step recorded and its submit is missed all the same', async () => {
  const world = await opened(),
    { driver, gpu } = world
  driver.addStatic(8, floor)
  driver.add(1, ball({ position: [0, 0.2, 0] }))
  driver.add(2, ball({ position: [2, 1, 0] }))
  for (let k = 0; k < 35; k++) driver.step(STEP)
  const encoder = gpu.device.createCommandEncoder()
  for (let k = 0; k < 40; k++) driver.step(STEP, encoder)
  driver.removeStatic(8)
  gpu.device.queue.submit([encoder.finish()])
  driver.submitted()
  await steps(world, 60)
  for (const id of [1, 2])
    assert.ok(driver.state(id).position[1] < -1, `${id}: ${driver.state(id).position}`)
})

test('a static body taken away out of reach of a flying one sends it nothing', async () => {
  const world = await opened(),
    { driver, gpu } = world
  driver.addStatic(8, still({ type: 'box', halfExtents: [1, 1, 1] }, [500, 0, 0]))
  driver.add(1, ball({ position: [0, 50, 0] }))
  await steps(world, 20)
  // The same change of the static world, with and without a body in reach of what goes.
  const sent = async (id: number) => {
    const { writes } = gpu.counts
    driver.removeStatic(id)
    await steps(world, 1)
    return gpu.counts.writes - writes
  }
  const far = await sent(8)
  driver.addStatic(9, still({ type: 'box', halfExtents: [1, 1, 1] }, [0, 48.5, 0]))
  await steps(world, 1)
  assert.equal((await sent(9)) - far, 2)
})

test('a body whose ground goes is told awake, for the driver it may go on in', async () => {
  const world = await opened(),
    { driver } = world
  driver.addStatic(8, floor)
  driver.add(1, ball({ position: [0, 0.2, 0] }))
  await steps(world, 60)
  assert.equal(driver.state(1).asleep, true)
  driver.removeStatic(8)
  assert.equal(driver.state(1).asleep, false)
})

test('a gravity the host writes pulls the debris from the next move of the view', async () => {
  const gravity = [0, 0, 0],
    world = await opened({ gravity }),
    { driver } = world
  driver.add(1, ball())
  await steps(world, 30)
  gravity[1] = 10
  driver.setView([0, 0, 0], [0, 0, 1], 0, 0)
  await steps(world, 60)
  assert.ok(driver.state(1).position[1] > 2)
})

test('debris pass through a static body that senses, or that stops nothing that moves', async () => {
  const world = await opened(),
    { driver } = world
  driver.addStatic(8, { ...floor, sensor: true })
  driver.add(1, ball())
  await steps(world, 90)
  assert.ok(driver.state(1).position[1] < -1)
  assert.equal(driver.serves(ball({ contacts: true })), 'it tells no contact')
  assert.equal(driver.serves(ball({ continuous: true })), 'it sweeps no body along its move')
  await assert.rejects(opened({ gravity: [0, -9.8] }), /gravity is not 3 finite numbers/)
})

test('it refuses what it would do wrongly: a mesh, a body that meets others, one too many', async () => {
  const { driver } = await opened({ capacity: 1 })
  const mesh: Shape = { type: 'mesh', positions: [0, 0, 0, 0, 0, 1, 1, 0, 0], indices: [0, 1, 2] }
  assert.match(driver.serves(ball({ shape: mesh })) as string, /no contact for the shape "mesh"/)
  assert.match(driver.serves(ball({ role: 'prop' })) as string, /meets bodies that move/)
  assert.equal(driver.serves(ball()), true)
  driver.add(1, ball())
  assert.equal(driver.serves(ball()), 'its 1 places are taken')
  driver.remove(1)
  assert.equal(driver.serves(ball()), true)
})

test('a static shape it cannot meet stops it for as long as that shape is there', async () => {
  const { driver } = await opened()
  assert.equal(driver.stopped(), undefined)
  driver.addStatic(9, still({ type: 'hull', points: [0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1] }))
  assert.equal(driver.stopped(), 'a static hull has no volume')
  driver.removeStatic(9)
  assert.equal(driver.stopped(), undefined)
})

test('steps recorded in the encoder of the host wait for its submit, and read back only after it', async () => {
  const { driver, gpu } = await opened()
  driver.addStatic(9, floor)
  driver.add(1, ball())
  const { queue } = gpu.device
  for (let frame = 0; frame < 5; frame++) {
    const encoder = gpu.device.createCommandEncoder()
    for (let k = 0; k < 5; k++) driver.step(STEP, encoder)
    assert.deepEqual([gpu.counts.dispatches, gpu.counts.reads], [5 * frame, frame < 3 ? 0 : 1])
    assert.throws(() => driver.step(STEP), /not submitted/)
    assert.throws(() => driver.step(2 * STEP, encoder), /not submitted/)
    queue.submit([encoder.finish()])
    driver.submitted()
  }
  await gpu.land()
  const { position } = driver.state(1)
  // Fifteen steps of a fall: the sum of the speeds each gave.
  assert.ok(Math.abs(position[1] - (1 - 9.8 * STEP * STEP * 120)) < 0.005, `${position}`)
})

test('a static body added between two recorded steps is met from the first step after their submit', async () => {
  const { driver, gpu } = await opened()
  driver.addStatic(9, floor)
  driver.add(1, ball())
  const { writes } = (driver.step(STEP, gpu.device.createCommandEncoder()), { ...gpu.counts })
  driver.addStatic(8, floor)
  driver.step(STEP, gpu.device.createCommandEncoder())
  assert.equal(gpu.counts.writes, writes)
  driver.submitted()
  driver.step(STEP, gpu.device.createCommandEncoder())
  assert.ok(gpu.counts.writes > writes)
})

test('a static body that comes or goes sends its own words and the small tree, no other body', async () => {
  const { driver, gpu } = await opened()
  const block: Shape = { type: 'box', halfExtents: [1, 1, 1] }
  driver.add(1, ball({ position: [0, 0.2, 0] }))
  driver.add(2, ball({ position: [30, 0.2, 0] }))
  // More triangles than the buffers hold at first: they grow, and keep what is there.
  for (let k = 0; k < 30; k++) driver.addStatic(100 + k, still(block, [3 * k, -1, 0]))
  await steps({ driver, gpu }, 60)
  assert.deepEqual([driver.pose(1).exact, driver.pose(2).exact], [true, true])
  const sent = (change: () => void) => {
    driver.remove(2)
    const { bytes } = gpu.counts
    change()
    driver.add(2, ball({ position: [30, 3, 0] }))
    driver.step(STEP)
    return gpu.counts.bytes - bytes
  }
  const none = sent(() => {}),
    // A block is 12 triangles and at most 15 nodes, the tree over 31 bodies at most 61 nodes.
    most = none + 12 * 48 + 15 * 32 + 61 * 32 + 31 * 32
  assert.ok(sent(() => driver.addStatic(200, still(block, [-9, -1, 0]))) <= most)
  assert.ok(sent(() => driver.removeStatic(200)) <= most)
  // Neither was near the body at rest: it was not awakened.
  assert.equal(driver.pose(1).exact, true)
})

test('a static body whose tree came from another thread is met as one built here', async () => {
  const block: Shape = { type: 'box', halfExtents: [5, 1, 5] }
  const { position, rotation, friction, restitution } = still(block)
  const triangles = staticTriangles(block) as Triangles
  const built = staticTree({ triangles, position, rotation, friction, restitution })!
  const tree = structuredClone(built, { transfer: [built.nodes, built.triangles.buffer] })
  const rests = async (add: (driver: DebrisDriver) => void) => {
    const { driver, gpu } = await opened()
    driver.add(1, ball())
    add(driver)
    await steps({ driver, gpu }, 120)
    return { driver, pose: driver.pose(1) }
  }
  const { driver, pose } = await rests((driver) => driver.addStaticTree(7, tree)),
    here = await rests((driver) => driver.addStatic(7, still(block)))
  assert.equal(pose.exact, true)
  assert.deepEqual(pose, here.pose)
  driver.removeStatic(7)
  assert.equal(driver.pose(1).exact, false, 'its ground is gone')
  assert.throws(() => driver.addStaticTree(8, built), /0 nodes and 0 triangles is not whole/)
})

/** The files `entry` runs, through its imports of values. */
async function filesOf(entry: URL, seen = new Set<string>()) {
  if (seen.has(entry.pathname)) return seen
  seen.add(entry.pathname)
  const text = await readFile(entry, 'utf8')
  for (const [, at] of text.matchAll(/^(?:import|export) (?!type\b)[^']*from '([^']+)'/gm))
    await filesOf(new URL(at, entry), seen)
  return seen
}

test('the entry of a worker runs no WebGPU code', async () => {
  const files = [...(await filesOf(new URL('./worker.ts', import.meta.url)))]
  assert.ok(files.length > 2)
  for (const file of files)
    assert.doesNotMatch(await readFile(file, 'utf8'), /GPUDevice|GPUBufferUsage|createBuffer/, file)
})

test('a static world the device has no room for stops the driver until it is smaller', async () => {
  const gpu = fakeDevice()
  Object.assign(gpu.device.limits, { maxStorageBufferBindingSize: 48 * 300 })
  const driver = await createDebrisDriver({ device: gpu.device, capacity: 4 })
  driver.add(1, ball())
  driver.addStatic(1, floor)
  driver.addStatic(2, still({ type: 'sphere', radius: 1 }, [0, -9, 0]))
  driver.step(STEP)
  assert.match(
    driver.stopped()!,
    /^the static (nodes|triangles) take \d+ bytes, the device binds 14400$/,
  )
  driver.removeStatic(2)
  assert.equal(driver.stopped(), undefined)
  await steps({ driver, gpu }, 120)
  assert.equal(driver.pose(1).exact, true)
})
