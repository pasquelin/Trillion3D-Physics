// Debris over round static shapes, which the step meets by triangles: the shipped program run on the
// processor, as in `debrisStep.test.ts`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DEBRIS_SHAPE, DEBRIS_STATE } from './debrisLayout.ts'
import { debrisRun } from './debrisRun.fixture.ts'
import { ball, body, box, capsule, leaning, near, piece, UPRIGHT } from './debrisScene.fixture.ts'

test('debris of every shape meet a static ball and a static pillar where their surface is', () => {
  // A ball of a metre and a lying capsule: dropped about the top, none goes inside.
  const starts = Array.from({ length: 24 }, (_, k) =>
    body({
      ...{
        shape: [box([0.1, 0.1, 0.1]), ball(0.1), capsule(0.1, 0.1)][k % 3],
        rotation: leaning(7 * k),
      },
      ...{ position: [0.07 * (k % 8) - 0.25, 1.3 + 0.1 * k, 0.05 * (k % 5) - 0.1], friction: 0.05 },
      linear: [0, k % 4 ? 0 : -50, 0],
    }),
  )
  for (const [shape, rotation] of [
    [ball(1), UPRIGHT],
    [capsule(2, 1), [Math.SQRT1_2, 0, 0, Math.SQRT1_2]],
  ] as const) {
    const run = debrisRun([piece(shape, { rotation, friction: 0.05 })], starts)
    for (let k = 0; k < 150; k++) {
      run.step(1)
      for (const { position } of run.bodies) {
        const away = Math.hypot(position[0], position[1], shape.type === 'sphere' ? position[2] : 0)
        // Half of 0.1 m less the error of the triangles, the slop, and what one hard landing sinks.
        assert.ok(away > 1.05, `${position} at step ${k}`)
      }
    }
    // No flat of the triangles holds a ball that the true surface would not.
    for (const { position, half } of run.bodies)
      if (half[3] === DEBRIS_SHAPE.sphere) assert.ok(position[1] < 0.9, `${position} stayed on it`)
  }
  // Upright, its top is a cap a box lies on.
  const pillar = piece({ type: 'cylinder', halfHeight: 1, radius: 0.5 }, { position: [0, -1, 0] })
  const lying = debrisRun([pillar], [body({ position: [0, 1, 0], rotation: UPRIGHT })])
  lying.step(240)
  assert.equal(lying.bodies[0].angular[3], DEBRIS_STATE.asleep)
  near(lying.bodies[0].position[1], 0.4, 0.011, 'height on the pillar')
})
