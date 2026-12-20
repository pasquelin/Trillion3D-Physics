// A body as the game writes it, and as the drivers read it: every field there, checked.
import { from, numbers, unit } from './check.ts'
import { CHANNEL, checkedFilter, type CheckedFilter, type Filter } from './filter.ts'
import { ROLES, type Role, type RoleEntry } from './roles.ts'
import { checkedShape, type Shape } from './shape.ts'

export type { Part, Primitive, Shape } from './shape.ts'

/** Where a body is and how it moves. */
export type BodyState = {
  /** Metres. */
  position: ArrayLike<number>
  /** A unit quaternion `x, y, z, w`. */
  rotation: ArrayLike<number>
  /** m/s. */
  linear: ArrayLike<number>
  /** rad/s about the world's axes. */
  angular: ArrayLike<number>
  asleep: boolean
}

export type BodyOptions<R extends string = Role> = Partial<BodyState> & {
  shape: Shape
  position: ArrayLike<number>
  /** What it is to the game, which picks its driver: a `prop` by default. */
  role?: R
  /** `static` never moves, `kinematic` goes where `moveTo` sends it and nothing stops it, `dynamic`
   *  moves by forces. `dynamic` by default. */
  motion?: 'static' | 'kinematic' | 'dynamic'
  /** Kilograms; left out, `density` times its volume. */
  mass?: number
  /** kg/m³, 1000 by default. */
  density?: number
  friction?: number
  restitution?: number
  gravityScale?: number
  /** Speed lost a second, linear then angular. */
  damping?: readonly [number, number]
  /** rad/s. */
  maxAngularVelocity?: number
  /** Swept along its move, so that it passes through nothing however fast it goes. */
  continuous?: boolean
  /** Its contacts are told after each step, with any body (`contacts()`). */
  contacts?: boolean
  /** It stops nothing and nothing stops it: it tells, as contacts, what it overlaps. */
  sensor?: boolean
  /** What it stops and what it senses: by default, every body stops every other. */
  filter?: Filter
}

/** A body with every field, as a driver takes it. `mass` 0 is `density` times its volume. */
export type Body = Required<Omit<BodyOptions<string>, 'role' | 'filter'>> & {
  role: string
  filter: CheckedFilter
  meets: RoleEntry['meets']
}

const MOTIONS = ['static', 'kinematic', 'dynamic']

/** What the role and the motion of a body rule out among its options. */
function refuseMisfits(options: BodyOptions<string>, role: string, meets: RoleEntry['meets']) {
  const { motion = 'dynamic', linear = [], angular = [], filter } = options
  if (!MOTIONS.includes(motion))
    throw new RangeError(`no motion is called "${motion}": ${MOTIONS.join(', ')}`)
  if (motion !== 'dynamic' && [...Array.from(linear), ...Array.from(angular)].some(Boolean))
    throw new RangeError(`a ${motion} body takes no speed`)
  if (motion !== 'static' && filter?.channel === CHANNEL.static)
    throw new RangeError(`channel ${CHANNEL.static} is the static bodies', and this one moves`)
  if (meets !== 'static') return
  if (motion !== 'dynamic')
    throw new RangeError(`a ${role} body is ${motion}: it moves by itself, and meets static ones alone`)
  if (options.sensor || filter)
    throw new RangeError(`a ${role} body takes no sensor and no filter: its role says what it meets`)
}

/** `options` with every field, each checked, its role read in `roles`. */
export function bodyFrom(
  options: BodyOptions<string>,
  roles: Readonly<Record<string, RoleEntry>> = ROLES,
): Body {
  const { role = 'prop', motion = 'dynamic' } = options
  if (!Object.hasOwn(roles, role))
    throw new RangeError(`no role is called "${role}": ${Object.keys(roles).join(', ')}`)
  const { meets } = roles[role]
  refuseMisfits(options, role, meets)
  const sensor = options.sensor ?? false
  const channel = sensor ? CHANNEL.sensor : motion === 'static' ? CHANNEL.static : CHANNEL.moving
  const [linearLoss, angularLoss] = options.damping ?? [0.01, 0]
  return {
    role,
    meets,
    motion,
    shape: checkedShape(options.shape),
    position: numbers('position', options.position, 3),
    rotation: unit('rotation', options.rotation ?? [0, 0, 0, 1], 4),
    linear: numbers('linear', options.linear ?? [0, 0, 0], 3),
    angular: numbers('angular', options.angular ?? [0, 0, 0], 3),
    asleep: options.asleep ?? false,
    mass: options.mass === undefined ? 0 : from('mass', options.mass, 0, true),
    density: from('density', options.density ?? 1000, 0, true),
    friction: from('friction', options.friction ?? 0.7, 0),
    restitution: from('restitution', options.restitution ?? 0.3, 0),
    gravityScale: from('gravityScale', options.gravityScale ?? 1, -Infinity),
    damping: [from('damping', linearLoss, 0), from('damping', angularLoss, 0)],
    maxAngularVelocity: from(
      'maxAngularVelocity',
      options.maxAngularVelocity ?? 20 * Math.PI,
      0,
      true,
    ),
    continuous: options.continuous ?? false,
    sensor,
    contacts: sensor || (options.contacts ?? false),
    filter: checkedFilter(options.filter ?? { channel }),
  }
}
