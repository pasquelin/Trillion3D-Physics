// Joints on the real Jolt module.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { JointOptions } from '../src/index.ts'
import { box, near, nearAll, open, sphere, steps, type World } from './jolt.fixture.ts'

const weightless = { gravity: [0, 0, 0] }
const still = { damping: [0, 0] as const }
/** A turned post and a bar beside it, not touching. */
function pair(world: World) {
  const turn = [0, Math.SQRT1_2, 0, Math.SQRT1_2],
    post = world.add({ motion: 'static', shape: box(0.2, 1, 0.2), position: [0, 0, 0], rotation: turn })
  const bar = world.add({ ...still, shape: box(0.5, 0.1, 0.1), position: [1, 0, 0], rotation: turn })
  return { post, bar }
}
/** The turn of `rotation` about z, rad. */
const about = (rotation: ArrayLike<number>, axis: number) =>
  2 * Math.atan2(rotation[axis], rotation[3])

test('a fixed joint holds a body where it is; taken out, the body falls', async () => {
  const world = await open(),
    { post, bar } = pair(world),
    joint = world.addJoint({ type: 'fixed', a: bar, b: post, point: [0.5, 0, 0] })
  steps(world, 60)
  nearAll(world.pose(bar).position, [1, 0, 0])
  nearAll(world.pose(bar).rotation, [0, Math.SQRT1_2, 0, Math.SQRT1_2])
  world.removeJoint(joint)
  steps(world, 60)
  assert.ok(world.pose(bar).position[1] < -3)
  assert.throws(() => world.removeJoint(joint), /no joint has the id/)
})

test('a point joint to the world lets a body swing at its distance', async () => {
  const world = await open(),
    ball = world.add({ ...still, shape: sphere(0.2), position: [2, 5, 0] })
  world.addJoint({ type: 'point', a: ball, point: [0, 5, 0] })
  steps(world, 45)
  const [x, y] = world.pose(ball).position
  near(Math.hypot(x, y - 5), 2)
  assert.ok(y < 4)
})

test('a hinge turns about its axis alone, within its limits', async () => {
  const world = await open(),
    { post, bar } = pair(world)
  world.addJoint({
    ...{ type: 'hinge', a: bar, b: post, point: [0, 0, 0], axis: [0, 0, 2], limits: [-0.5, 0.2] },
  })
  steps(world, 240)
  // Its weight turns it down from x, until it has turned half a radian.
  const { position } = world.pose(bar)
  nearAll(position, [Math.cos(0.5), -Math.sin(0.5), 0])
})

test('a motor turns a hinge at a speed, holds an angle, and lets go', async () => {
  const world = await open(weightless),
    wheel = world.add({ ...still, shape: { type: 'cylinder', halfHeight: 0.1, radius: 1 }, position: [0, 0, 0] })
  const joint = world.addJoint({
    ...{ type: 'hinge', a: wheel, point: [0, 0, 0], axis: [0, 1, 0] },
    motor: { type: 'velocity', target: 1 },
  })
  steps(world, 60)
  near(about(world.pose(wheel).rotation, 1), 1, 0.05)
  world.setMotor(joint, { type: 'position', target: -0.5 })
  steps(world, 240)
  near(about(world.pose(wheel).rotation, 1), -0.5)
  world.setMotor(joint)
  world.setVelocity(wheel, [0, 0, 0], [0, 1, 0])
  steps(world, 60)
  near(about(world.pose(wheel).rotation, 1), 0.5, 0.05)
})

test('a slider slides along its axis alone, to its limit, by a bounded motor', async () => {
  const world = await open(weightless),
    { post, bar } = pair(world)
  const joint = world.addJoint({
    ...{ type: 'slider', a: bar, b: post, point: [0, 0, 0], axis: [1, 0, 0], limits: [0, 2] },
    motor: { type: 'velocity', target: 1 },
  })
  steps(world, 60)
  nearAll(world.pose(bar).position, [2, 0, 0], 0.05)
  steps(world, 120)
  nearAll(world.pose(bar).position, [3, 0, 0])
  // Its matter weighs 40 kg: 20 N for a second give it half a metre a second.
  world.setMotor(joint, { type: 'velocity', target: -10, maxForce: 20 })
  steps(world, 60)
  near(world.jolt.state(bar).linear[0], -0.5)
})

test('jointed bodies pass through each other unless they are told to collide', async () => {
  for (const collide of [false, true]) {
    const world = await open(weightless),
      [one, two] = [0, 1].map((x) => world.add({ ...still, shape: sphere(0.6), position: [x, 0, 0] }))
    world.addJoint({ type: 'slider', a: two, b: one, point: [0, 0, 0], axis: [1, 0, 0], collide })
    steps(world, 60)
    const apart = world.pose(two).position[0] - world.pose(one).position[0]
    near(apart, collide ? 1.2 : 1)
  }
})

test('a joint goes with its body, and its place is taken again', async () => {
  const world = await open(),
    { post, bar } = pair(world),
    options = { type: 'fixed', b: post, point: [0, 0, 0] } as const,
    first = world.addJoint({ ...options, a: bar })
  steps(world, 1)
  world.remove(bar)
  assert.throws(() => world.setMotor(first), /no joint has the id/)
  const next = world.add({ shape: sphere(0.2), position: [1, 0, 0] }),
    second = world.addJoint({ ...options, a: next })
  assert.notEqual(second, first)
  steps(world, 30)
  nearAll(world.pose(next).position, [1, 0, 0])
})

test('a joint that makes no sense is refused', async () => {
  const world = await open(),
    { post, bar } = pair(world),
    debris = world.add({ role: 'debris', shape: sphere(0.2), position: [0, 9, 0] })
  const hinge = { type: 'hinge', a: bar, b: post, point: [0, 0, 0], axis: [0, 0, 1] } as const
  const refused = (more: object, why: RegExp) =>
    assert.throws(() => world.addJoint({ ...hinge, ...more } as JointOptions), why)
  refused({ type: 'rope' }, /no joint is called "rope"/)
  refused({ b: bar }, /two different bodies/)
  refused({ a: post, b: undefined }, /one dynamic body/)
  refused({ a: debris }, /no prop has the id/)
  refused({ axis: [0, 0, 0] }, /axis is all zeros/)
  refused({ limits: [0.1, 1] }, /not about 0/)
  refused({ limits: [-4, 0] }, /within a half turn/)
  refused({ motor: { type: 'velocity', target: NaN } }, /motor target is NaN/)
  refused({ motor: { type: 'position', target: 4 } }, /over a half turn/)
  refused({ motor: { type: 'velocity', target: 1, maxForce: 0 } }, /maxForce is 0/)
  const fixed = world.addJoint({ type: 'fixed', a: bar, b: post, point: [0, 0, 0] })
  assert.throws(() => world.setMotor(fixed), /a fixed joint has no motor/)
  steps(world, 1)
})
