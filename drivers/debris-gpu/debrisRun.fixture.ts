// The shipped debris step run on the processor (`shaderRun`), in 32 bits as a GPU's: bodies and a
// static world as the driver writes them, each step through the program's own `stepBody`.
import { shaderRun } from './wgslRun/shaderRun.fixture.ts'
import { F32_SCOPE } from './wgslRun/shaderRunF32.fixture.ts'
import { GRAVITY, PENETRATION_SLOP, RESTITUTION_THRESHOLD, STEP } from '../../web/src/settings.ts'
import { MAX_CONTACTS } from './debrisContactsWgsl.ts'
import { DEBRIS_BODY_FLOATS, STATIC_NODE_WORDS, STATIC_TRIANGLE_FLOATS } from './debrisLayout.ts'
import { writeDebris, type DebrisStart } from './debrisRecord.ts'
import { DEBRIS_STEP_PROGRAM } from './debrisStepWgsl.ts'
import { staticWorldWords, type StaticPiece, type StaticWords } from './staticWorld.ts'

const vec4 = (floats: Float32Array, at: number) => Array.from(floats.subarray(at, at + 4))

/** A static world's nodes and triangles as the program reads them. */
function staticScope({ nodes, triangles, nodeCount, triangleCount }: StaticWords) {
  const floats = new Float32Array(nodes),
    words = new Uint32Array(nodes)
  return {
    staticNodes: Array.from({ length: nodeCount }, (_, k) => {
      const at = k * STATIC_NODE_WORDS
      return {
        low: Array.from(floats.subarray(at, at + 3)),
        a: words[at + 3],
        high: Array.from(floats.subarray(at + 4, at + 7)),
        b: words[at + 7],
      }
    }),
    staticTriangles: Array.from({ length: triangleCount }, (_, k) => {
      const at = k * STATIC_TRIANGLE_FLOATS
      return { a: vec4(triangles, at), b: vec4(triangles, at + 4), c: vec4(triangles, at + 8) }
    }),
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
export function stepOver(world: StaticWords, records: Float32Array, words: ArrayLike<number>) {
  const bodies = Array.from({ length: words[4] }, (_, k) => bodyScope(records, k))
  const { stepBody } = shaderRun<{ stepBody(index: number): void }>(
    DEBRIS_STEP_PROGRAM,
    ['stepBody'],
    {
      ...F32_SCOPE,
      ...staticScope(world),
      bodies,
      step: {
        ...{ gravity: [words[0], words[1], words[2]], dt: words[3] },
        ...{ count: words[4], bounceFrom: words[5], slop: words[6], pad: 0 },
      },
      contacts: new Array(MAX_CONTACTS),
      stack: [],
    },
  )
  return {
    bodies,
    records: () => bodies.flatMap((body) => Object.values(body).flat()),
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
  return stepOver(staticWorldWords(world), floats, [
    ...[...GRAVITY, STEP, starts.length, bounceFrom, PENETRATION_SLOP],
  ])
}
