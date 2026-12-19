/** What a debris body is to the GPU step: the shapes it has a contact for. */
export const DEBRIS_SHAPE = { box: 0, sphere: 1, capsule: 2 } as const
/** A slot's state: no body, one simulated, one at rest, one held still while the view is elsewhere. */
export const DEBRIS_STATE = { empty: 0, awake: 1, asleep: 2, paused: 3 } as const

/** Floats of a body's record (`DEBRIS_BODY_WGSL`), and where each field starts. */
export const DEBRIS_BODY_FLOATS = 44
export const DEBRIS_AT = {
  position: 0,
  maxSpin: 3,
  rotation: 4,
  linear: 8,
  still: 11,
  angular: 12,
  state: 15,
  half: 16,
  shape: 19,
  invInertia: 20,
  gravityScale: 23,
  matter: 24,
  /** The pose it had as its clock of stillness (`still`) began. */
  at: 28,
  facing: 32,
  /** The pose the last step started from: its own once it is at rest. */
  previousPosition: 36,
  previousRotation: 40,
} as const

/** A body: its masses are per unit of mass, which a contact with a body that never moves cancels. */
export const DEBRIS_BODY_WGSL = `struct DebrisBody{position:vec4f,rotation:vec4f,linear:vec4f,angular:vec4f,half:vec4f,inertia:vec4f,matter:vec4f,at:vec4f,facing:vec4f,previousPosition:vec4f,previousRotation:vec4f,}`

/** Floats of a step's parameters, and where each field starts. `shift` is read by `shiftDebris`
 *  alone: how far the origin just moved. A view of zeros sees everything. */
export const DEBRIS_STEP_FLOATS = 20
export const DEBRIS_STEP_AT = {
  gravity: 0,
  dt: 3,
  count: 4,
  bounceFrom: 5,
  slop: 6,
  sinHalf: 7,
  shift: 8,
  cosHalf: 11,
  eye: 12,
  range: 15,
  facing: 16,
} as const
export const DEBRIS_STEP_WGSL = `struct DebrisStep{gravity:vec3f,dt:f32,count:f32,bounceFrom:f32,slop:f32,sinHalf:f32,shift:vec3f,cosHalf:f32,eye:vec3f,range:f32,facing:vec3f,pad:f32,}`

/** Words of a node of a static tree: its box, and its two children, or a leaf's first item and
 *  `LEAF_BIT` with its count. The items of a static body's tree are its triangles, those of the
 *  world's tree the static bodies. A body's tree counts its nodes and its triangles from its own first. */
export const STATIC_NODE_WORDS = 8
export const LEAF_BIT = 0x80000000
export const STATIC_NODE_WGSL = `struct StaticNode{low:vec3f,a:u32,high:vec3f,b:u32,}`

/** Words of a static body: its middle from the origin, then where its nodes and its triangles start. */
export const STATIC_BODY_WORDS = 8
export const STATIC_BODY_WGSL = `struct StaticBody{at:vec3f,nodes:u32,triangles:u32,}`

/** Floats of a static triangle: its corners from its body's middle, its friction, restitution and active edges (a bit an
 *  edge `k`, from corner `k` to the next) in their fourth numbers. */
export const STATIC_TRIANGLE_FLOATS = 12
export const STATIC_TRIANGLE_WGSL = `struct StaticTriangle{a:vec4f,b:vec4f,c:vec4f,}`

/** Nodes a walk holds at most: 32 of the world's tree and 32 of a body's (`MOST_DEPTH`). */
export const STATIC_STACK = 64
