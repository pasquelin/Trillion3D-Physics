// A body as the game writes it, and as the drivers read it: every field there, checked.
import { ROLES, type Role, type RoleEntry } from './roles.ts'

export type Shape =
  | { type: 'box'; halfExtents: ArrayLike<number> }
  | { type: 'sphere'; radius: number }
  /** Upright along y: `halfHeight` is its cylinder's alone, without the two half balls. */
  | { type: 'capsule'; halfHeight: number; radius: number }
  /** Static. Three numbers a vertex, three indices a triangle, counter-clockwise seen from its front. */
  | { type: 'mesh'; positions: ArrayLike<number>; indices: ArrayLike<number> }
  /** Static. `samples` heights a side, row by row along x; `scale` is a quad's width, the height's
   *  factor and a quad's depth; `holes` has a value other than 0 for each quad that is none. */
  | {
      type: 'heightField'
      samples: number
      scale: ArrayLike<number>
      heights: ArrayLike<number>
      holes?: ArrayLike<number>
    }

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
  /** `dynamic` by default. */
  motion?: 'static' | 'dynamic'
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
}

/** A body with every field, as a driver takes it. `mass` 0 is `density` times its volume. */
export type Body = Required<Omit<BodyOptions<string>, 'role'>> & {
  role: string
  meets: RoleEntry['meets']
}

const numbers = (what: string, values: ArrayLike<number>, count: number) => {
  const out = Array.from(values)
  if (out.length !== count || !out.every(Number.isFinite))
    throw new RangeError(`${what} is not ${count} finite numbers`)
  return out
}

/** `value`, refused when it is no finite number from `least`, or is `least` itself where `above`. */
function from(what: string, value: number, least: number, above = false) {
  if (!Number.isFinite(value) || value < least || (above && value === least))
    throw new RangeError(`${what} is ${value}, not a number ${above ? 'above' : 'from'} ${least}`)
  return value
}

function unit(values: ArrayLike<number>) {
  const q = numbers('rotation', values, 4),
    length = Math.hypot(...q)
  if (!(length > 0)) throw new RangeError('rotation is a quaternion of zeros')
  return q.map((value) => value / length)
}

/** `shape` checked; a mesh and a height field copied, so a later write to the game's arrays moves
 *  nothing. */
function checkedShape(shape: Shape): Shape {
  switch (shape.type) {
    case 'box': {
      const halfExtents = numbers('halfExtents', shape.halfExtents, 3)
      for (const half of halfExtents) from('a half extent', half, 0, true)
      return { type: 'box', halfExtents }
    }
    case 'sphere':
      return { type: 'sphere', radius: from('radius', shape.radius, 0, true) }
    case 'capsule':
      return {
        type: 'capsule',
        halfHeight: from('halfHeight', shape.halfHeight, 0, true),
        radius: from('radius', shape.radius, 0, true),
      }
    case 'mesh': {
      const positions = Float32Array.from(shape.positions),
        indices = Uint32Array.from(shape.indices),
        vertices = positions.length / 3
      if (!Number.isInteger(vertices) || !positions.every(Number.isFinite))
        throw new RangeError('the mesh positions are not finite numbers, three a vertex')
      if (!indices.length || indices.length % 3)
        throw new RangeError('the mesh indices are none, or not three a triangle')
      if (indices.some((index) => index >= vertices))
        throw new RangeError(`a mesh index names no vertex of its ${vertices}`)
      return { type: 'mesh', positions, indices }
    }
    case 'heightField': {
      const { samples, holes } = shape
      if (!Number.isInteger(samples) || samples < 2)
        throw new RangeError(`a height field has ${samples} samples a side, not 2 or more`)
      const heights = numbers('heights', shape.heights, samples ** 2),
        quads = (samples - 1) ** 2
      if (holes && holes.length !== quads) throw new RangeError(`holes is not ${quads} values`)
      return {
        ...{ type: 'heightField', samples, heights, scale: numbers('scale', shape.scale, 3) },
        ...(holes && { holes: Uint8Array.from(holes, (hole) => (hole ? 1 : 0)) }),
      }
    }
    default:
      throw new RangeError(`no shape is called "${(shape as { type: unknown }).type}"`)
  }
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
  if (motion === 'static' && meets === 'static')
    throw new RangeError(`a ${role} body is static, and meets the static ones alone`)
  const [linearLoss, angularLoss] = options.damping ?? [0.01, 0]
  return {
    ...{ role, meets, motion, shape: checkedShape(options.shape) },
    position: numbers('position', options.position, 3),
    rotation: unit(options.rotation ?? [0, 0, 0, 1]),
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
  }
}
