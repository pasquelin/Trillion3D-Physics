// The shipped debris step run on the processor (`shaderRun`), in 32 bits as a GPU's: bodies and a
// static world as the driver writes them, each step through the program's own `stepBody`.
import { shaderRun } from './wgslRun/shaderRun.fixture.ts'
import { F32_SCOPE } from './wgslRun/shaderRunF32.fixture.ts'
import { GRAVITY, PENETRATION_SLOP, RESTITUTION_THRESHOLD, STEP } from '../../web/src/settings.ts'
import { MAX_CONTACTS } from './debrisContactsWgsl.ts'
import {
  DEBRIS_BODY_FLOATS,
  DEBRIS_STEP_FLOATS,
  STATIC_BODY_WORDS,
  STATIC_NODE_WORDS,
  STATIC_TRIANGLE_FLOATS,
} from './debrisLayout.ts'
import { writeDebris, type DebrisStart } from './debrisRecord.ts'
import { DEBRIS_STEP_PROGRAM } from './debrisStepWgsl.ts'
import { staticTree, worldTree, type StaticPiece } from './staticWorld.ts'

const vec4 = (floats: Float32Array, at: number) => Array.from(floats.subarray(at, at + 4))

/** The bytes of the static world's buffers. */
export type StaticBytes = Record<'nodes' | 'triangles' | 'worldNodes' | 'bodies', ArrayBuffer>

/** Each run of `words` words of `bytes` as `read` reads it, as floats and as words. */
const records = <T>(
  bytes: ArrayBuffer,
  words: number,
  read: (floats: Float32Array, words: Uint32Array) => T,
) =>
  Array.from({ length: bytes.byteLength / (4 * words) }, (_, k) =>
    read(
      new Float32Array(bytes, 4 * words * k, words),
      new Uint32Array(bytes, 4 * words * k, words),
    ),
  )
const nodesOf = (bytes: ArrayBuffer) =>
  records(bytes, STATIC_NODE_WORDS, (floats, words) => ({
    ...{ low: Array.from(floats.subarray(0, 3)), a: words[3] },
    ...{ high: Array.from(floats.subarray(4, 7)), b: words[7] },
  }))

/** A static world as the program reads it. */
const staticScope = ({ nodes, triangles, worldNodes, bodies }: StaticBytes) => ({
  ...{ staticNodes: nodesOf(nodes), worldNodes: nodesOf(worldNodes) },
  staticTriangles: records(triangles, STATIC_TRIANGLE_FLOATS, (floats) => ({
    ...{ a: vec4(floats, 0), b: vec4(floats, 4), c: vec4(floats, 8) },
  })),
  staticBodies: records(bodies, STATIC_BODY_WORDS, (floats, words) => ({
    ...{ at: Array.from(floats.subarray(0, 3)), nodes: words[3], triangles: words[4] },
  })),
})

/** The static world of `pieces`, one body after the other in each buffer. */
function staticBytes(pieces: readonly StaticPiece[]): StaticBytes {
  const trees = pieces.map(staticTree).filter((tree) => tree !== undefined)
  let [firstNode, firstTriangle] = [0, 0]
  const placed = trees.map((tree) => {
    const at = { ...tree, firstNode, firstTriangle }
    firstNode += tree.nodes.byteLength / (4 * STATIC_NODE_WORDS)
    firstTriangle += tree.triangles.length / STATIC_TRIANGLE_FLOATS
    return at
  })
  const joined = (parts: ArrayBuffer[]) =>
    Uint8Array.from(parts.flatMap((part) => Array.from(new Uint8Array(part)))).buffer
  const { nodes, bodies } = worldTree(placed, [0, 0, 0])
  return {
    nodes: joined(trees.map((tree) => tree.nodes)),
    triangles: joined(trees.map(({ triangles }) => triangles.buffer)),
    ...{ worldNodes: nodes, bodies },
  }
}

/** The record at `floats`' body `k` as the program reads it, its fields in their order. */
function bodyScope(floats: Float32Array, k: number) {
  const field = (n: number) => vec4(floats, k * DEBRIS_BODY_FLOATS + 4 * n)
  return {
    ...{ position: field(0), rotation: field(1), linear: field(2), angular: field(3) },
    ...{ half: field(4), inertia: field(5), matter: field(6) },
    ...{ at: field(7), facing: field(8) },
    ...{ previousPosition: field(9), previousRotation: field(10) },
  }
}

/** The step of the bodies `records` holds over `world`, its parameters `words` (`DebrisStep`):
 *  `bodies` as the program leaves them, `records()` as a buffer holds them. */
export function stepOver(world: StaticBytes, records: Float32Array, words: ArrayLike<number>) {
  const bodies = Array.from({ length: words[4] }, (_, k) => bodyScope(records, k))
  const { stepBody, shiftDebris } = shaderRun<{
    stepBody(index: number): void
    shiftDebris(id: number[]): void
  }>(DEBRIS_STEP_PROGRAM, ['stepBody', 'shiftDebris'], {
    ...F32_SCOPE,
    ...staticScope(world),
    bodies,
    step: {
      ...{ gravity: [words[0], words[1], words[2]], dt: words[3] },
      ...{ count: words[4], bounceFrom: words[5], slop: words[6], sinHalf: words[7] },
      ...{ shift: [words[8], words[9], words[10]], cosHalf: words[11] },
      ...{ eye: [words[12], words[13], words[14]], range: words[15] },
      ...{ facing: [words[16], words[17], words[18]], pad: 0 },
    },
    contacts: new Array(MAX_CONTACTS),
    stack: [],
  })
  return {
    bodies,
    records: () => bodies.flatMap((body) => Object.values(body).flat()),
    /** Every body taken to the origin moved by the parameters' `shift`. */
    shift: () => bodies.forEach((_, k) => shiftDebris([k, 0, 0])),
    step(times: number) {
      for (let t = 0; t < times; t++) for (let k = 0; k < bodies.length; k++) stepBody(k)
    },
  }
}

/** `starts` over `world` at the settings a world has by default. */
export function debrisRun(world: readonly StaticPiece[], starts: readonly DebrisStart[]) {
  const floats = new Float32Array(starts.length * DEBRIS_BODY_FLOATS)
  starts.forEach((start, k) => writeDebris(floats, k, start))
  const bounceFrom = RESTITUTION_THRESHOLD * STEP
  return stepOver(staticBytes(world), floats, [
    ...[...GRAVITY, STEP, starts.length, bounceFrom, PENETRATION_SLOP],
    ...new Array(DEBRIS_STEP_FLOATS - 7).fill(0),
  ])
}
