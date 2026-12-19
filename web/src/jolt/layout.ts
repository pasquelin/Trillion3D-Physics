// The word layouts the Jolt module reads and writes (`drivers/jolt/world/layout.h`), as far as a
// page writes them: every word is 32 bits, read as `uint32` or `float32` in place. `layout.h` says
// what each command carries; `test/layout.test.ts` holds these numbers to it.

/** The digest of the layouts: a module built from others is refused. */
export const LAYOUT_DIGEST = 3720234150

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
/** The filters the module knows from its start. */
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

/** Words of a pose record: `engine id | asleep bit, position, quaternion, linear, angular`. */
export const POSE_WORDS = 14
export const ASLEEP_BIT = 0x80000000
/** Words of an event record: `type, engine id a, engine id b, impulse, px, py, pz`. */
export const EVENT_WORDS = 7

/** What `jolt_error` answers after a failed step. */
export const MODULE_ERROR = ['NONE', 'BODY_LIMIT', 'UNKNOWN_BODY', 'BAD_SHAPE', 'BAD_COMMAND']
