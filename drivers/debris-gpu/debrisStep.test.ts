// The shipped debris step (`debrisStepWgsl.ts`) run on the processor: what falls lands on the static
// world it meets — a floor, a slope, a field, a thin sheet struck fast, a ridge —, slides as its
// friction lets it, bounces as its restitution says, and comes to rest there.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Shape } from '../../web/src/body.ts'
import { STEP } from '../../web/src/settings.ts'
import { staleOf } from '../../core/printed.ts'
import { DEBRIS_STATE } from './debrisLayout.ts'
import { debrisRun } from './debrisRun.fixture.ts'
import {
  ball,
  body,
  box,
  capsule,
  floor,
  leaning,
  near,
  piece,
  UPRIGHT,
} from './debrisScene.fixture.ts'
import { DEBRIS_STEP_PROGRAM } from './debrisStepWgsl.ts'
import { printedWgsl } from './printWgsl.ts'

for (const [name, start, rest] of [
  ['box', {}, 0.4],
  ['sphere', { shape: ball(0.3) }, 0.3],
  ['capsule', { shape: capsule(0.4, 0.2), rotation: leaning(80) }, 0.2],
] as const)
  test(`a ${name} falls on a floor, rests on it and is written no more`, () => {
    const run = debrisRun([floor()], [body(start)])
    run.step(900)
    const [fallen] = run.bodies
    assert.equal(fallen.angular[3], DEBRIS_STATE.asleep)
    near(fallen.position[1], rest, 0.011, 'height')
    run.step(1)
    const kept = structuredClone(fallen)
    run.step(5)
    assert.deepEqual(run.bodies[0], kept)
  })

/** A sheet of no thickness at y = 0, `half` metres a side about `x`, its diagonal under its middle. */
function sheet(half: number, x = 0) {
  const [a, b] = [x - half, x + half]
  const positions = new Float32Array([a, 0, -half, a, 0, half, b, 0, half, b, 0, -half])
  return floor({
    ...{ position: [0, 0, 0] },
    triangles: { positions, indices: new Uint32Array([0, 1, 2, 0, 2, 3]) },
  })
}

test('a record keeps the pose its last step started from, its own one step after it rests', () => {
  const run = debrisRun([floor()], [body({ position: [0.3, 0.6, 0.2] })])
  const poseOf = ({ position, rotation }: (typeof run.bodies)[0]) => [
    ...position.slice(0, 3),
    ...rotation,
  ]
  let before = poseOf(run.bodies[0])
  for (let rested = 0; rested < 2;) {
    if (run.bodies[0].angular[3] === DEBRIS_STATE.asleep) rested++
    run.step(1)
    const [{ previousPosition, previousRotation }] = run.bodies
    assert.deepEqual([...previousPosition.slice(0, 3), ...previousRotation], before)
    before = poseOf(run.bodies[0])
  }
})

test('a box at 200 m/s does not pass a sheet of no thickness', () => {
  const run = debrisRun(
    [sheet(1000)],
    [body({ shape: box([0.05, 0.05, 0.05]), position: [0.1, 2, 0.3], linear: [0, -200, 0] })],
  )
  for (let k = 0; k < 600; k++) {
    run.step(1)
    assert.ok(run.bodies[0].position[1] > 0, `under the sheet at step ${k}`)
  }
})

test('balls struck on the edge two faces share pass it nowhere, kilometres from the origin', () => {
  for (const x of [0, 3000]) {
    const starts = Array.from({ length: 24 }, (_, k) => {
      const at = -40 + 3.37 * k
      return body({
        ...{ shape: ball(0.04), linear: [0, -150, 0] },
        position: [x + at, 1 + 0.07 * k, at],
      })
    })
    const run = debrisRun([sheet(50, x)], starts)
    run.step(30)
    for (const { position } of run.bodies) assert.ok(position[1] > 0, `${position} from x ${x}`)
  }
})

test('a box holds on a slope its friction bears, and slides down one it does not', () => {
  const lean = leaning(20)
  const slide = (friction: number) => {
    const run = debrisRun(
      [floor({ position: [0, 0, 0], rotation: lean, friction })],
      [body({ position: [0, 1.6, 0], rotation: lean, friction, restitution: 0 })],
    )
    run.step(180)
    return run.bodies[0]
  }
  const held = slide(0.7),
    slid = slide(0.05)
  assert.equal(held.angular[3], DEBRIS_STATE.asleep)
  near(held.position[0], 0, 0.3, 'held')
  assert.ok(slid.position[0] < -3, `slid to ${slid.position[0]}`)
})

test('a ball rebounds by the mean of the two restitutions, and not at all without one', () => {
  const rebound = (restitution: number) => {
    const run = debrisRun(
      [floor({ restitution })],
      [
        body({
          ...{ shape: ball(0.2), position: [0, 2.2, 0], restitution },
          damping: [0, 0],
        }),
      ],
    )
    let top = 0
    for (let k = 0, up = false; k < 120; k++) {
      run.step(1)
      up ||= run.bodies[0].linear[1] > 0.5
      if (up) top = Math.max(top, run.bodies[0].position[1] - 0.2)
    }
    return top
  }
  // From 2 m at half its speed: a quarter of the height.
  near(rebound(0.5), 0.5, 0.08, 'rebound')
  assert.equal(rebound(0), 0)
})

test('a box rests on a height field, and falls through its hole', () => {
  const count = 9,
    heights = Array.from({ length: count * count }, (_, k) => 0.2 * Math.sin(k % count))
  const holes = new Array((count - 1) ** 2).fill(0)
  for (const k of [0, 1, 2, 3].flatMap((z) => [0, 1, 2, 3].map((x) => z * (count - 1) + x)))
    holes[k] = 1
  const field: Shape = {
    ...{ type: 'heightField', samples: count, scale: [1, 1, 1], heights, holes },
  }
  const run = debrisRun(
    [piece(field)],
    [body({ position: [6, 2, 6] }), body({ position: [2, 2, 2], rotation: UPRIGHT })],
  )
  run.step(900)
  assert.equal(run.bodies[0].angular[3], DEBRIS_STATE.asleep)
  assert.ok(run.bodies[0].position[1] > 0)
  assert.ok(run.bodies[1].position[1] < -10)
})

test('a box falling flat on a ridge thinner than itself is borne by it, not run through', () => {
  const ridge = piece(box([5, 1, 0.01]), { position: [0, -1, 0] })
  const run = debrisRun([ridge], [body({ position: [0, 1, 0], rotation: UPRIGHT })])
  run.step(60)
  near(run.bodies[0].position[1], 0.4, 0.02, 'height')
})

/** Steps `run`, and fails where a body is held and keeps its speed: the step that stops it short of a
 *  face leaves it in contact, and the next ones take its speed, a few where its spin is at its most. */
function stepUnheld(run: ReturnType<typeof debrisRun>, times: number) {
  const held = run.bodies.map(() => 0)
  for (let t = 0; t < times; t++) {
    const before = run.bodies.map(({ position }) => position)
    run.step(1)
    run.bodies.forEach(({ position, linear, angular }, k) => {
      const moved = Math.hypot(...[0, 1, 2].map((a) => position[a] - before[k][a])),
        speed = Math.hypot(linear[0], linear[1], linear[2])
      const stopped = speed > 1 && moved < 0.1 * speed * STEP
      held[k] = stopped && angular[3] === DEBRIS_STATE.awake ? held[k] + 1 : 0
      assert.ok(held[k] < 6, `body ${k} held at ${position} at step ${t}, speed ${speed}`)
    })
  }
}

test('a capsule that lands fast and tilted, one end past the face, is borne and comes to rest', () => {
  const starts = Array.from({ length: 8 }, (_, k) =>
    body({
      ...{ shape: capsule(0.4, 0.1), rotation: leaning(10 + 10 * k) },
      ...{ position: [2 * k - 7, 2 + 0.21 * k, 0.3], linear: [0, -100, 0] },
    }),
  )
  const run = debrisRun([sheet(1000)], starts)
  stepUnheld(run, 1500)
  for (const { position, angular } of run.bodies) {
    assert.equal(angular[3], DEBRIS_STATE.asleep)
    near(position[1], 0.1, 0.011, 'height')
  }
})

/** Two slopes of `degrees` that fall away from the z axis, on either side of it. */
function roof(degrees: number) {
  const low = -10 * Math.tan((degrees * Math.PI) / 180)
  const positions = new Float32Array([
    ...[-10, low, -10, -10, low, 10, 0, 0, 10, 0, 0, -10],
    ...[10, low, 10, 10, low, -10],
  ])
  const indices = new Uint32Array([0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5])
  return floor({ position: [0, 0, 0], triangles: { positions, indices } })
}

const lying = [Math.SQRT1_2, 0, 0, Math.SQRT1_2]
for (const [name, start, height] of [
  ['ball', { shape: ball(0.12) }, 0.12],
  ['capsule along', { shape: capsule(0.4, 0.1), rotation: lying }, 0.1],
  ['capsule across', { shape: capsule(1, 0.1), rotation: leaning(90) }, 0.1],
  ['box wider than the fold', { shape: box([1.5, 0.1, 1.5]), rotation: UPRIGHT }, 0.1],
] as const)
  test(`a ${name} on the fold of two nearly flat faces is borne by it`, () => {
    for (const speed of [0, -100]) {
      const falling = body({
        ...start,
        position: [0, 1.3, 0.2],
        linear: [0, speed, 0],
      })
      const run = debrisRun([roof(2)], [{ ...falling, restitution: 0 }])
      stepUnheld(run, 120)
      const [x, y] = run.bodies[0].position
      near(y + Math.abs(x) * Math.tan(Math.PI / 90), height, 0.012, 'height over the fold')
    }
  })

test('a body of any shape that strikes an edge askew is never held off it', () => {
  const turn = (k: number) => {
    const q = [Math.sin(k), Math.cos(2.3 * k), Math.sin(3.1 * k + 1), 0.4]
    return q.map((v) => v / Math.hypot(...q))
  }
  const shapes = [
    { shape: box([0.2, 0.1, 0.15]) },
    { shape: ball(0.12) },
    { shape: capsule(0.15, 0.08) },
  ] as const
  // Shot across the top of a block two metres wide, at its near edge.
  const starts = Array.from({ length: 36 }, (_, k) =>
    body({
      ...{ ...shapes[k % 3], rotation: turn(k), position: [-3 - 0.07 * k, 0.5, 0.1 * k - 1.8] },
      linear: [60 + 2 * k, -(60 + 2 * k) * (0.5 / (2.05 + 0.07 * k)), 0],
    }),
  )
  for (const world of [piece(box([1, 1, 2]), { position: [0, -1, 0] }), sheet(1)])
    stepUnheld(debrisRun([world], starts), 90)
})

test('a ball rolls, and a box slides, over the edge two flat faces share as over one face', () => {
  const run = debrisRun(
    [sheet(10)],
    [
      body({ shape: ball(0.2), position: [-2, 0.2, 0.1], linear: [3, 0, 0] }),
      body({ position: [-2, 0.4, 0.1], rotation: UPRIGHT, linear: [5, 0, 0], friction: 0 }),
    ],
  )
  for (let k = 0; k < 120; k++) {
    run.step(1)
    for (const { linear } of run.bodies) near(linear[1], 0, 0.01, `step ${k}: upward speed`)
  }
  assert.ok(run.bodies[0].position[0] > 1 && run.bodies[1].position[0] > 1)
})

test('a body that trembles in place sleeps, and one that creeps does not', () => {
  const rolling = { shape: ball(0.2), position: [0, 0.2, 0] }
  const run = debrisRun([floor()], [body(rolling), body(rolling)])
  for (let k = 0; k < 60; k++) {
    // 0.2 m/s there and back, a step each: 3 mm. And 0.05 m/s one way: 2.5 cm in half a second.
    const [trembling, creeping] = run.bodies
    if (trembling.angular[3] === DEBRIS_STATE.awake) trembling.linear[0] = k % 2 ? -0.2 : 0.2
    creeping.linear[0] = 0.05
    run.step(1)
  }
  assert.equal(run.bodies[0].angular[3], DEBRIS_STATE.asleep)
  assert.equal(run.bodies[1].angular[3], DEBRIS_STATE.awake)
})

test('a ball that lands as it flies on rolls on at five sevenths of its speed, however deep it sank', () => {
  // Heights a little apart: the step that lands finds each ball at another depth.
  const starts = Array.from({ length: 12 }, (_, k) =>
    body({
      ...{ shape: ball(0.15), position: [-8, 5 + 0.03 * k, 0], rotation: UPRIGHT },
      ...{ linear: [2, 0, 0], damping: [0, 0], friction: 0.7, restitution: 0.1 },
    }),
  )
  const run = debrisRun([floor()], starts)
  run.step(180)
  for (const { linear } of run.bodies) near(linear[0], (2 * 5) / 7, 0.03, 'speed')
})

test('a ball that rolls slowly one way sleeps where Jolt puts it to sleep, and a faster one rolls on', () => {
  // The top of a rolling ball goes twice as fast as its centre: 2.5 cm in half a second, then 4.5 cm,
  // about the 3 cm a ball of Jolt's 1.5 cm radius is wide.
  const rolling = (speed: number) =>
    body({
      shape: ball(0.2),
      position: [0, 0.2, 0],
      linear: [speed, 0, 0],
      angular: [0, 0, -speed / 0.2],
    })
  const run = debrisRun([floor()], [rolling(0.025), rolling(0.045)])
  run.step(40)
  assert.equal(run.bodies[0].angular[3], DEBRIS_STATE.asleep)
  assert.equal(run.bodies[1].angular[3], DEBRIS_STATE.awake)
})

test('the program names nothing by a word WGSL reserves, which this run takes and a device refuses', () => {
  const code = DEBRIS_STEP_PROGRAM.replace(/\/\/.*/g, '')
  const reserved =
    /\b(active|as|auto|common|export|filter|final|from|get|import|layout|match|meta|mod|module|move|new|of|pass|patch|precise|ref|resource|self|set|shared|smooth|static|target|this|type|use|where|with)\b/
  assert.equal(reserved.exec(code)?.[0], undefined)
})

test('a world of no triangle bears nothing, and a step over it runs', () => {
  const run = debrisRun([], [body()])
  run.step(60)
  assert.ok(run.bodies[0].position[1] < 0)
})

test('the program printed for a native host is the one a page runs', () => {
  assert.deepEqual(staleOf(printedWgsl()), [])
})

test('a move that ends on a face, to what 32 bits round, is held in front of it', () => {
  // A kilometre up, places are 0.06 mm apart, and the floor's top is between two of them: a move that
  // ends just above it may be rounded below.
  const top = piece(box([20, 1.00002, 20]), { position: [0, 999, 0] })
  const starts = Array.from({ length: 200 }, (_, k) =>
    body({
      ...{ shape: ball(0.02), position: [0.3, 1001.6, 0.2], damping: [0, 0], gravityScale: 0 },
      linear: [0, -96 - (k - 100) * 6e-5, 0],
    }),
  )
  const run = debrisRun([top], starts)
  run.step(4)
  const through = run.bodies.filter(({ position }) => position[1] < 999.9)
  assert.equal(through.length, 0)
})
