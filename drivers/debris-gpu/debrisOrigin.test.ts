// Debris far from the world's origin: the records are from one the host puts near, and moves.
import test from 'node:test'
import assert from 'node:assert/strict'
import { STEP } from '../../web/src/settings.ts'
import { ball, opened, still, steps } from './driverScene.fixture.ts'

const FAR = [50_000, 0, -50_000]
const floorAt = ([x, y, z]: number[]) =>
  still({ type: 'box', halfExtents: [5, 1, 5] }, [x, y - 1, z])
/** A box thrown flat across a floor about `at`, which it slides on to a stop. */
const thrown = ([x, y, z]: number[]) =>
  ball({
    shape: { type: 'box', halfExtents: [0.2, 0.2, 0.2] },
    ...{ position: [x + 0.3, y + 0.3, z + 0.7], linear: [1, 0, 0.5] },
  })
const from = (position: ArrayLike<number>, at: number[]) => at.map((v, a) => position[a] - v)

test('a box thrown at 50 km goes as at the origin, to a tenth of a millimetre', async () => {
  const ended: number[][] = []
  for (const at of [[0, 0, 0], FAR]) {
    const world = await opened({ origin: at })
    world.driver.addStatic(9, floorAt(at))
    world.driver.add(1, thrown(at))
    await steps(world, 240)
    const { position, exact } = world.driver.pose(1)
    assert.ok(exact)
    ended.push(from(position, at))
  }
  ended[0].forEach((v, a) => assert.ok(Math.abs(v - ended[1][a]) < 1e-4, `${ended}`))
})

test('the origin moved as bodies fly, rest and are read changes nothing of where they are', async () => {
  const ended: number[][] = []
  for (const moves of [false, true]) {
    const { driver, gpu } = await opened({ origin: FAR })
    driver.addStatic(9, floorAt(FAR))
    driver.add(1, thrown(FAR))
    for (let k = 0; k < 240; k++) {
      driver.step(STEP)
      // As a read is under way: it lands from the origin it was asked at.
      if (moves && k % 50 === 44) {
        driver.setOrigin([FAR[0] + k, 7, FAR[2] - 3 * k])
        // Written from the new origin, and not moved by the pass that moved the others.
        if (k === 44) driver.add(2, thrown([FAR[0] + 2, 0, FAR[2]]))
      }
      if (gpu.counts.reads) await gpu.land()
      if (moves && k === 44) {
        const { position } = driver.state(1)
        assert.ok(Math.abs(position[0] - FAR[0]) < 5 && Math.abs(position[1]) < 2, `${position}`)
      }
    }
    if (moves) assert.ok(Math.abs(driver.state(2).position[0] - FAR[0] - 2) < 4)
    const { position, exact } = driver.pose(1)
    assert.ok(exact)
    ended.push(from(position, FAR))
  }
  ended[0].forEach((v, a) => assert.ok(Math.abs(v - ended[1][a]) < 1e-3, `${ended}`))
})

test('an origin is whole metres, and stays while a recorded step waits for its submit', async () => {
  const { driver, gpu } = await opened()
  assert.throws(() => driver.setOrigin([0.5, 0, 0]), RangeError)
  driver.add(1, ball())
  driver.step(STEP, gpu.device.createCommandEncoder())
  assert.throws(() => driver.setOrigin([1, 0, 0]), /not submitted/)
  driver.submitted()
  driver.setOrigin([1, 0, 0])
  assert.deepEqual(driver.origin(), [1, 0, 0])
})
