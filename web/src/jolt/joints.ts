// Joints between two bodies, or a body and the world, as JOINT's words.
import { from, numbers, unit } from '../check.ts'
import type { Body } from '../body.ts'
import type { Pose } from '../driver.ts'
import type { CommandWriter } from './commands.ts'
import { JOINT, MOTOR, NO_INDEX, OP } from './layout.ts'

export type Motor = {
  /** Drives to a speed, or to a place by a soft spring: a body far from its hinge swings about it
   *  before it settles. */
  type: 'velocity' | 'position'
  /** A hinge's, rad/s or rad; a slider's, m/s or m: of `a` as seen from `b`. */
  target: number
  /** The most it pushes: N·m for a hinge, N for a slider. No bound by default. */
  maxForce?: number
}

export type JointOptions = {
  /** The body held. */
  a: number
  /** The body that holds it: the world when left out. */
  b?: number
  /** Where they are joined, in the world, metres. */
  point: ArrayLike<number>
  /** Whether the two bodies still stop each other: `false` by default. */
  collide?: boolean
} & (
  | { /** `fixed` holds every move, `point` lets every turn free. */ type: 'fixed' | 'point' }
  | {
      /** `hinge` turns about `axis`, `slider` slides along it. */
      type: 'hinge' | 'slider'
      /** In the world. */
      axis: ArrayLike<number>
      /** How far `a` goes from where it is, the least from 0 down, the most from 0 up: rad, within a
       *  half turn, or m. */
      limits?: readonly [number, number]
      motor?: Motor
    }
)

/** What the joints ask of the driver: a prop by its id, an error for another body. */
type PropOf = (id: number) => { engine: number; body: Body }

/** `v` turned by the opposite of the unit quaternion `q`. */
function unturned([x, y, z, w]: ArrayLike<number> & Iterable<number>, v: readonly number[]) {
  const cross = (a: readonly number[], b: readonly number[]) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
  const back = [-x, -y, -z],
    once = cross(back, v).map((value, k) => 2 * (value + w * v[k])),
    twice = cross(back, once)
  // v + 2 q × (q × v + w v), whose last term the cross product of q with w v gives.
  return v.map((value, k) => value + twice[k])
}

/** A direction at a right angle to `axis`. */
function across(axis: readonly number[]) {
  const least = axis.reduce((at, value, k) => (Math.abs(value) < Math.abs(axis[at]) ? k : at), 0)
  return unit(
    'normal',
    axis.map((value, k) => (k === least ? 1 : 0) - axis[least] * value),
    3,
  )
}

function motorWords(type: JointOptions['type'], motor: Motor | undefined) {
  if (!motor) return { mode: MOTOR.off, target: 0, maxForce: 0 }
  if (motor.type !== 'velocity' && motor.type !== 'position')
    throw new RangeError(`no motor is called "${motor.type}": velocity, position`)
  const target = from('the motor target', motor.target, -Infinity)
  if (type === 'hinge' && motor.type === 'position' && Math.abs(target) > Math.PI)
    throw new RangeError(`the motor target is ${target}, over a half turn`)
  // The module takes 0 for no bound.
  const maxForce = motor.maxForce === undefined ? 0 : from('maxForce', motor.maxForce, 0, true)
  return { mode: MOTOR[motor.type], target, maxForce }
}

function limitsOf(type: 'hinge' | 'slider', limits: readonly [number, number] | undefined) {
  const most = type === 'hinge' ? Math.PI : Infinity
  if (!limits) return [-most, most]
  const [low, high] = numbers('limits', limits, 2)
  if (low > 0 || high < 0 || low < -most || high > most)
    throw new RangeError(`limits are ${low} and ${high}: not about 0${type === 'hinge' ? ', within a half turn' : ''}`)
  return [low, high]
}

export function createJoints(
  commands: CommandWriter,
  propOf: PropOf,
  poseOf: (id: number) => Pose,
  /** Called before a command is written: runs those that wait once they are many. */
  runMany: () => void,
) {
  const held = new Map<number, { slot: number; type: JointOptions['type']; ends: number[] }>(),
    free: number[] = []
  let used = 0,
    last = 0

  function end(id: number | undefined, point: number[], axis: number[], normal: number[]) {
    if (id === undefined) return { engine: NO_INDEX, frame: [...point, ...axis, ...normal] }
    const { engine } = propOf(id),
      { position, rotation } = poseOf(id),
      from = point.map((value, k) => value - position[k])
    return { engine, frame: [from, axis, normal].flatMap((v) => unturned(rotation, v)) }
  }
  const jointOf = (id: number) => {
    const joint = held.get(id)
    if (!joint) throw new RangeError(`no joint has the id ${id}`)
    return joint
  }
  const drop = (id: number) => {
    free.push(jointOf(id).slot)
    held.delete(id)
  }

  return {
    /** Joins two bodies where they are, and answers the joint's id, never given again. */
    addJoint(options: JointOptions) {
      const { type, a, b } = options
      if (!['fixed', 'point', 'hinge', 'slider'].includes(type))
        throw new RangeError(`no joint is called "${type}": fixed, point, hinge, slider`)
      if (a === b) throw new RangeError('a joint holds two different bodies')
      const ends = b === undefined ? [a] : [a, b]
      if (!ends.some((id) => propOf(id).body.motion === 'dynamic'))
        throw new RangeError('a joint holds one dynamic body at least')
      const moves = type === 'hinge' || type === 'slider',
        point = numbers('point', options.point, 3),
        axis = moves ? unit('axis', options.axis, 3) : [1, 0, 0],
        normal = across(axis),
        limits = moves ? limitsOf(type, options.limits) : [0, 0],
        { mode, target, maxForce } = motorWords(type, moves ? options.motor : undefined)
      runMany()
      const one = end(a, point, axis, normal),
        other = end(b, point, axis, normal),
        slot = free.pop() ?? used++,
        id = ++last
      held.set(id, { slot, type, ends })
      commands.put(
        [OP.joint, slot, JOINT[type], one.engine, other.engine, mode, 0, 0],
        // No spring and no breaking.
        [...one.frame, ...other.frame, ...limits, 0, 0, target, maxForce, 0, 0],
      )
      commands.put([options.collide ? 0 : 1])
      return id
    },
    /** Takes a joint out; its bodies are woken. */
    removeJoint(id: number) {
      const { slot } = jointOf(id)
      runMany()
      commands.put([OP.unjoint, slot])
      drop(id)
    },
    /** Drives a hinge or a slider by `motor`, or lets it free without one. */
    setMotor(id: number, motor?: Motor) {
      const { slot, type } = jointOf(id)
      if (type !== 'hinge' && type !== 'slider')
        throw new RangeError(`a ${type} joint has no motor`)
      const { mode, target, maxForce } = motorWords(type, motor)
      runMany()
      commands.put([OP.motor, slot, mode, 0], [target, maxForce])
    },
    /** Forgets the joints of a body that leaves: the module takes them out with it. */
    forget(body: number) {
      for (const [id, { ends }] of held) if (ends.includes(body)) drop(id)
    },
  }
}
