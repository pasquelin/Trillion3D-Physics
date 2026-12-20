// The word layouts the Jolt module reads and writes (`drivers/jolt/world/layout.h`), as far as a
// page writes them: every word is 32 bits, read as `uint32` or `float32` in place. `layout.h` says
// what each command carries; `test/layout.test.ts` holds these numbers to it.

/** The digest of the layouts: a module built from others is refused. */
export const LAYOUT_DIGEST = 2444572372

/** Command opcodes, the first word of each command. */
export const OP = {
  ...{ add: 1, remove: 2, teleport: 3, moveKinematic: 4, velocity: 5, impulse: 6, wake: 7 },
  ...{ gravity: 8, gravityScale: 9, view: 10, flags: 11, material: 12 },
  ...{ character: 13, characterMove: 14, restore: 15, release: 16, buoyancy: 17 },
  ...{ joint: 18, unjoint: 19, motor: 20, vehicle: 21, unvehicle: 22, drive: 23 },
  ...{ soft: 24, filter: 25, angularVelocity: 26, angularImpulse: 27, impulseAt: 28 },
  ...{ ragdoll: 29, ragdollDrive: 30, ragdollPose: 31, heightFieldWrite: 32 },
  ...{ ragdollTarget: 33, ragdollWeapon: 34, ragdollShot: 35, ragdollTune: 36 },
  ...{ ragdollLimits: 37, ragdollAct: 38, ragdollJointPose: 39, ragdollCollision: 40 },
  vehicleTune: 41,
} as const

/** Shape kinds of ADD. */
export const SHAPE = {
  ...{ box: 0, sphere: 1, capsule: 2, cylinder: 3, triangles: 4, hull: 5, cooked: 6 },
  ...{ compound: 7, heightField: 8 },
} as const
/** How a body moves. */
export const MOTION = { static: 0, kinematic: 1, dynamic: 2 } as const
/** Per-body flag bits. */
export const FLAG = {
  ...{ sensor: 1, ccd: 2, events: 4, hidden: 8, asleep: 16, decorative: 32 },
} as const
/** The filters the module knows from its start, for raw words: the facade defines its own after. */
export const BUILT_IN_FILTER = { static: 0, moving: 1, decorative: 2, avatar: 3 } as const
/** The quad material rank of a height field's hole. */
export const HEIGHT_FIELD_HOLE = 255

/**
 * Words of the fixed part of ADD: `op, engine id, motion, filter, shape, flags, px, py, pz, qx, qy,
 * qz, qw, a, b, c, mass, density, friction, restitution, gravityScale, linearDamping,
 * angularDamping, vertexCount, indexCount, maxAngularVelocity, centre of mass offset x, y, z,
 * inertia scale x, y, z`, then `vertexCount × 3` floats and `indexCount` words.
 */
export const ADD_WORDS = 32

/** A body's engine id: its slot in these bits, the slot's generation above. */
export const BODY_INDEX = 0x00ffffff
export const GENERATION_SHIFT = 24
export const GENERATIONS = 128
/** Set on REMOVE's slot word when what rested on the body is to wake. */
export const REMOVE_WAKES = 0x80000000

/** The id of no body: a joint's world end, a query's miss. */
export const NO_INDEX = 0xffffffff
/** Words of a compound's part: `shape, a, b, c, px, py, pz, qx, qy, qz, qw`. */
export const PART_WORDS = 11

/** Words of FILTER: `op, id, channel, switches`, then the masks of the channels stopped and sensed,
 *  each `low, high`. */
export const FILTER_WORDS = 8
export const FILTER_BIT = { query: 1, physics: 2, still: 4 } as const
export const MAX_FILTERS = 65536

/** The shapes a query sweeps, its ray 0 (`shapes.cpp`, `queryPrimitive`). */
export const QUERY_SHAPE = { sphere: 1, box: 2, capsule: 3 } as const
/** Words of a cast: `shape, origin, travel, a, b, c, ignored body, channel, stop, sense, sought, stop
 *  by, ignored set`, and of its hit: `engine id, fraction, point, normal`. */
export const CAST_WORDS = 20
export const CAST_AT = {
  ...{ kind: 0, origin: 1, travel: 4, extents: 7, ignored: 10, sought: 16, stop: 18 },
} as const
export const CAST_STOP = { channel: 0, sought: 1 } as const
export const HIT_WORDS = 8
/** Words of an overlap: `mode, shape, a, b, c, position, rotation, channel, stop, sense, sought,
 *  ignored body`, and of a body it met: `engine id, flags, sub-shape`. */
export const OVERLAP_WORDS = 20
export const OVERLAP_AT = {
  ...{ mode: 0, shape: 1, extents: 2, position: 5, rotation: 8, sought: 17, ignored: 19 },
} as const
export const OVERLAP = { multi: 0, any: 1, stopping: 2, multiSought: 3, anySought: 4 } as const
export const OVERLAP_HIT_WORDS = 3

/** Joint kinds of JOINT, and what its motor does. */
export const JOINT = {
  ...{ fixed: 0, point: 1, hinge: 2, slider: 3, distance: 4, cone: 5, swingTwist: 6 },
  ...{ sixDof: 7, path: 8, pulley: 9, gear: 10, rackAndPinion: 11 },
} as const
export const MOTOR = { off: 0, velocity: 1, position: 2 } as const
/**
 * Words of JOINT: `op, joint id, kind, engine id a, engine id b, motor mode, motor axis, extra count`,
 * the frame of `a` then of `b` (`point, axis, normal`, in the body's own frame, the world's for
 * `NO_INDEX`), then `limit min, limit max, spring frequency, spring damping, motor target, motor max
 * force, break force, break torque, apart` (1: the two bodies pass through each other).
 */
export const JOINT_WORDS = 35

/** Words of a pose record: `engine id | asleep bit, position, quaternion, linear, angular`. */
export const POSE_WORDS = 14
export const ASLEEP_BIT = 0x80000000
/** Words of an event record: `type, engine id a, engine id b, impulse, px, py, pz`. */
export const EVENT_WORDS = 7
export const EVENT = { begin: 1, end: 2, overlap: 3, struck: 4 } as const

/** What `jolt_error` answers after a failed step. */
export const MODULE_ERROR = ['NONE', 'BODY_LIMIT', 'UNKNOWN_BODY', 'BAD_SHAPE', 'BAD_COMMAND']
