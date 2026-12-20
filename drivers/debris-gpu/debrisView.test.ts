// What is out of view: paused where it is, and gone on with as it returns, as the Jolt driver does for
// a decorative body.
import test from 'node:test'
import assert from 'node:assert/strict'
import { STEP } from '../../web/src/settings.ts'
import { DEBRIS_AT, DEBRIS_BODY_FLOATS, DEBRIS_STATE } from './debrisLayout.ts'
import { ball, floor, opened, steps } from './driverScene.fixture.ts'

type World = Awaited<ReturnType<typeof opened>>
/** The record of body `id` as the GPU holds it. */
const recordOf = ({ driver }: World, id: number) => {
  const { bytes } = driver.records as unknown as { bytes: ArrayBuffer }
  return new Float32Array(bytes)
    .slice(DEBRIS_BODY_FLOATS * driver.slotOf(id)!)
    .slice(0, DEBRIS_BODY_FLOATS)
}
const stateOf = (world: World, id: number) => recordOf(world, id)[DEBRIS_AT.state]
const FORWARD = [0, 0, -1]

test('a body is simulated in the range and in the cone alone, by its box and not by its centre', async () => {
  const world = await opened({ capacity: 8, origin: [0, 100, 0] }),
    { driver } = world
  // From an eye at the height of 100 m that looks along -z, 45 degrees a side, to 10 m. The fifth
  // centre is out of the cone by a degree, and its box is not; the sixth is out whole.
  const places = [
    [0, 100, -5],
    [0, 100, 5],
    [0, 100, -10.15],
    [0, 100, -10.25],
    [5.2, 100, -5],
    [5.7, 100, -5],
    [0, 100, 0.1],
  ]
  places.forEach((position, k) => driver.add(k, ball({ position })))
  driver.setView([0, 100, 0], FORWARD, Math.PI / 4, 10)
  driver.step(STEP)
  const { awake, paused } = DEBRIS_STATE
  assert.deepEqual(
    places.map((_, k) => stateOf(world, k)),
    [awake, paused, awake, paused, awake, paused, awake],
  )
  // Without a cone, then without a range either.
  driver.setView([0, 100, 0], FORWARD, 0, 10)
  driver.step(STEP)
  assert.deepEqual(
    [1, 3, 5].map((k) => stateOf(world, k)),
    [awake, paused, awake],
  )
  driver.setView([0, 100, 0], FORWARD, 0, 0)
  driver.step(STEP)
  assert.equal(stateOf(world, 3), awake)
})

test('a paused body goes on from where it was, as if no time had passed', async () => {
  const ended = []
  for (const away of [0, 25]) {
    const world = await opened(),
      { driver } = world
    driver.addStatic(9, floor)
    driver.add(1, ball({ position: [0, 3, 0], linear: [0.5, 0, 0] }))
    await steps(world, 20)
    driver.setView([100, 0, 0], FORWARD, 0, 10)
    for (let k = 0; k < away; k++) driver.step(STEP)
    if (away) {
      const record = recordOf(world, 1)
      assert.deepEqual(
        record.slice(DEBRIS_AT.previousPosition, DEBRIS_AT.previousPosition + 3),
        record.slice(0, 3),
      )
    }
    driver.setView([0, 0, 0], FORWARD, 0, 10)
    for (let k = 0; k < 30; k++) driver.step(STEP)
    ended.push(recordOf(world, 1))
  }
  assert.deepEqual(ended[0], ended[1])
})

test('with every body at rest or out of view no step is recorded, until the view or a body comes', async () => {
  const world = await opened(),
    { driver, gpu } = world
  driver.add(1, ball())
  driver.setView([100, 0, 0], FORWARD, 0, 10)
  await steps(world, 16)
  const { dispatches } = gpu.counts
  await steps(world, 10)
  driver.setView([100, 0, 0], FORWARD, 0, 10)
  await steps(world, 10)
  assert.equal(gpu.counts.dispatches, dispatches)
  driver.setView([99, 0, 0], FORWARD, 0, 10)
  driver.step(STEP)
  assert.equal(gpu.counts.dispatches, dispatches + 1)
  await steps(world, 40)
  const held = gpu.counts.dispatches
  driver.add(2, ball())
  driver.step(STEP)
  assert.equal(gpu.counts.dispatches, held + 1)
})
