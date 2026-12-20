// The debris step on a real GPU: its program compiles, and boxes, balls and
// capsules dropped, some at 100 m/s, on a tilted field of hills held in a tray, all come to rest on
// it, none under the ground it fell on, and none written again once at rest.
import test from 'node:test'
import assert from 'node:assert/strict'
import { bodyFrom, type Shape } from '../../web/src/body.ts'
import { GRAVITY, PENETRATION_SLOP, RESTITUTION_THRESHOLD, STEP } from '../../web/src/settings.ts'
import { openDawn } from '../../web/test/dawn.ts'
import { createDebrisDriver } from './debrisDriver.ts'
import { createDebrisGpu } from './debrisGpu.ts'
import { DEBRIS_AT, DEBRIS_BODY_FLOATS, DEBRIS_STATE } from './debrisLayout.ts'
import { writeDebris } from './debrisRecord.ts'
import { staticTriangles, type Triangles } from './staticTriangles.ts'
import { staticTree } from './staticWorld.ts'

/** The field's half side, metres, its quads a side, and the bodies. */
const HALF = 20,
  QUADS = 40,
  BODIES = 3000
const ground = (x: number, z: number) => 0.6 * Math.sin(0.4 * x) * Math.cos(0.4 * z)

/** The hills, every quad its two triangles, facing up. */
function hills(): Triangles {
  const side = QUADS + 1,
    at = (k: number) => (2 * HALF * k) / QUADS - HALF
  const positions = Float32Array.from({ length: 3 * side * side }, (_, k) => {
    const v = Math.floor(k / 3),
      x = at(v % side),
      z = at(Math.floor(v / side))
    return [x, ground(x, z), z][k % 3]
  })
  const indices = Array.from({ length: QUADS * QUADS }, (_, q) => {
    const a = Math.floor(q / QUADS) * side + (q % QUADS),
      c = a + side + 1
    return [a, a + side, c, a, c, a + 1]
  }).flat()
  return { positions, indices: Uint32Array.from(indices) }
}

const still = { rotation: [0, 0, 0, 1], friction: 0.7, restitution: 0.1 }
/** The sequence over `[0, 1)` from `seed`: the same scene at every run. */
function randomFrom(seed: number) {
  let state = seed
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
}
const wall = (position: number[], halfExtents: number[]) => ({
  ...{ ...still, position },
  triangles: staticTriangles({ type: 'box', halfExtents }) as Triangles,
})

function records() {
  const next = randomFrom(5),
    floats = new Float32Array(BODIES * DEBRIS_BODY_FLOATS)
  const shapes: Shape[] = [
    { type: 'box', halfExtents: [0.2, 0.1, 0.15] },
    { type: 'sphere', radius: 0.12 },
    { type: 'capsule', halfHeight: 0.15, radius: 0.08 },
  ]
  for (let k = 0; k < BODIES; k++) {
    const turn = [next() - 0.5, next() - 0.5, next() - 0.5, next() + 0.1],
      length = Math.hypot(...turn)
    const place = () => (2 * next() - 1) * (HALF - 1)
    writeDebris(floats, k, {
      shape: shapes[k % 3],
      position: [place(), 3 + 10 * next(), place()],
      rotation: turn.map((q) => q / length),
      ...{ linear: [0, k % 5 ? 0 : -100, 0], angular: [0, 0, 0], asleep: false },
      ...{ friction: 0.6, restitution: 0.2, damping: [0.05, 0.3], gravityScale: 1 },
      maxAngularVelocity: 20 * Math.PI,
    })
  }
  return floats
}

async function settle() {
  const { device, errors, readBuffer } = await openDawn()
  const world = [
    { ...still, position: [0, 0, 0], triangles: hills() },
    ...[-1, 1].flatMap((s) => [
      wall([s * (HALF + 1), 0, 0], [1, 60, HALF + 2]),
      wall([0, 0, s * (HALF + 1)], [HALF + 2, 60, 1]),
    ]),
  ]
  const debris = await createDebrisGpu(device, BODIES),
    bounceFrom = RESTITUTION_THRESHOLD * STEP
  world.forEach((piece, id) => debris.statics.add(id, staticTree(piece)!))
  debris.sendWorld([0, 0, 0])
  debris.write(0, records())
  const view = { eye: [0, 0, 0], facing: [0, 0, 0], halfCone: 0, range: 0 }
  debris.setStep({ gravity: GRAVITY, dt: STEP, bounceFrom, slop: PENETRATION_SLOP, view }, BODIES)
  const run = async (steps: number) => {
    for (let done = 0; done < steps; done += 60) {
      const encoder = device.createCommandEncoder(),
        pass = encoder.beginComputePass()
      for (let k = 0; k < 60; k++) debris.encode(pass)
      pass.end()
      device.queue.submit([encoder.finish()])
    }
    return new Float32Array(await readBuffer(debris.bodies))
  }
  // Two minutes: after one, a ball or two in 3000 may still roll at the bottom of a hollow, which one
  // by the last bit of the arithmetic. Then a second more, for what is written at rest.
  const ended = await run(7200),
    after = await run(60)
  debris.dispose()
  device.destroy()
  return { ended, after, errors }
}

test('debris of every shape rests on hills, none under them, and is written no more', async () => {
  const { ended, after, errors } = await settle()
  assert.deepEqual(errors, [])
  let under = 0,
    awake = 0
  for (let at = 0; at < ended.length; at += DEBRIS_BODY_FLOATS) {
    const [x, y, z] = ended.subarray(at + DEBRIS_AT.position)
    // The quads stand within 3 cm of the curve they sample.
    if (!(y > ground(x, z) - 0.03)) under++
    if (ended[at + DEBRIS_AT.state] !== DEBRIS_STATE.asleep) awake++
  }
  assert.deepEqual({ under, awake }, { under: 0, awake: 0 })
  assert.deepEqual(after, ended)
})

test('the driver answers where debris came to rest, read back between its steps', async () => {
  const { device, errors } = await openDawn()
  const driver = await createDebrisDriver({ device, capacity: 100 })
  const floor = bodyFrom({
    ...{ motion: 'static', position: [0, -1, 0] },
    shape: { type: 'box', halfExtents: [20, 1, 20] },
  })
  driver.addStatic(1000, floor)
  for (let k = 0; k < 100; k++)
    driver.add(
      k,
      bodyFrom({
        ...{ role: 'debris', shape: { type: 'sphere', radius: 0.2 }, restitution: 0 },
        position: [(k % 10) - 5, 1 + 0.02 * k, Math.floor(k / 10) - 5],
      }),
    )
  for (let k = 0; k < 600; k++) {
    driver.step(STEP)
    if (k % 15 === 0) await device.queue.onSubmittedWorkDone()
  }
  for (let k = 0; k < 100; k++) {
    const { position, exact } = driver.pose(k)
    assert.ok(exact, `body ${k} is not at rest`)
    assert.ok(Math.abs(position[1] - 0.2) < 0.011, `body ${k} rests at ${position[1]}`)
  }
  driver.dispose()
  device.destroy()
  assert.deepEqual(errors, [])
})

test('at 50 km, in the encoder of the host: paused out of view, then at rest on round ground', async () => {
  const { device, errors } = await openDawn(),
    [x, z] = [50_000, -50_000]
  const driver = await createDebrisDriver({ device, capacity: 200, origin: [x, 0, z] })
  const add = (id: number, shape: Shape, position: number[]) =>
    driver.addStatic(id, bodyFrom({ motion: 'static', shape, position }))
  add(1000, { type: 'box', halfExtents: [40, 1, 40] }, [x, -1, z])
  for (let k = 0; k < 20; k++)
    add(1001 + k, { type: 'sphere', radius: 1 }, [
      x + 4 * (k % 5) - 8,
      0,
      z + 4 * Math.floor(k / 5) - 8,
    ])
  for (let k = 0; k < 200; k++)
    driver.add(
      k,
      bodyFrom({
        ...{ role: 'debris', shape: { type: 'box', halfExtents: [0.1, 0.1, 0.1] } },
        position: [x + (k % 20) - 10, 2 + 0.01 * k, z + Math.floor(k / 20) - 5],
      }),
    )
  /** Two steps a frame, in one encoder with the copy the host makes of its own. */
  const frames = async (count: number) => {
    for (let k = 0; k < count; k++) {
      const encoder = device.createCommandEncoder()
      for (let n = 0; n < 2; n++) driver.step(STEP, encoder)
      device.queue.submit([encoder.finish()])
      driver.submitted()
      if (k % 8 === 0) await device.queue.onSubmittedWorkDone()
    }
  }
  // Everything is farther than 10 m from this eye: nothing falls.
  driver.setView([x, 100, z], [0, -1, 0], 0, 10)
  await frames(30)
  for (let k = 0; k < 200; k++)
    assert.ok(Math.abs(driver.state(k).position[1] - 2 - 0.01 * k) < 1e-5)
  driver.setView([x, 10, z], [0, -1, 0], 0, 100)
  await frames(60)
  driver.setOrigin([x + 64, 3, z - 128])
  await frames(900)
  for (let k = 0; k < 200; k++) {
    const { position, exact } = driver.pose(k)
    assert.ok(exact, `body ${k} is not at rest`)
    // On the floor, or on a ball: never in either.
    assert.ok(position[1] > 0.089, `body ${k} rests at ${position}`)
    for (let b = 0; b < 20; b++) {
      const from = [x + 4 * (b % 5) - 8, 0, z + 4 * Math.floor(b / 5) - 8]
      assert.ok(
        Math.hypot(...position.map((v, a) => v - from[a])) > 1.08,
        `body ${k} is in ball ${b}`,
      )
    }
  }
  driver.dispose()
  device.destroy()
  assert.deepEqual(errors, [])
})
