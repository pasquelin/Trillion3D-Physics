import {
  CAST_WORDS,
  EVENT_WORDS,
  HIT_WORDS,
  LAYOUT_DIGEST,
  MODULE_ERROR,
  NO_INDEX,
  OVERLAP_HIT_WORDS,
  OVERLAP_WORDS,
  POSE_WORDS,
} from './layout.ts'

/** The module's flat C API, as far as this package calls it: `exports` holds the rest. */
interface JoltExports {
  _initialize(): void
  jolt_init(
    maxBodies: number,
    bodyPairs: number,
    contactConstraints: number,
    tempBytes: number,
    threads: number,
    step: number,
    restitutionThreshold: number,
  ): number
  jolt_buffer(which: number, words: number): number
  jolt_step(commandWords: number, dt: number, frameSteps: number): number
  jolt_update_error(): number
  jolt_refused_count(): number
  jolt_refused(i: number): number
  jolt_diverged_count(): number
  jolt_diverged(i: number): number
  jolt_error(): number
  jolt_layout_digest?(): number
  jolt_penetration_slop(slop: number): number
  jolt_fixed_step(step: number): number
  jolt_event_count(): number
  jolt_dropped_events(): number
  jolt_owed_leaves(): number
  jolt_cast_buffer(count: number): number
  jolt_cast(count: number): number
  jolt_overlap_buffer(): number
  jolt_overlap(): number
  jolt_overlap_hits(): number
  jolt_shape_triangles(handle: number): number
  jolt_shape_triangle_buffer(): number
  jolt_shape_triangles_release(): void
}

/** What one world may take. */
export type JoltBudget = {
  /** The most bodies at once. */
  bodies: number
  /** The most memory, bytes. */
  memoryBytes: number
  /** The most pairs of bodies near each other, and of contacts, in one step. */
  bodyPairs: number
  contactConstraints: number
}

export const DEFAULT_BUDGET: Readonly<JoltBudget> = {
  bodies: 16384,
  memoryBytes: 128 << 20,
  bodyPairs: 65536,
  contactConstraints: 32768,
}

const PAGE = 65536
/** Pages the module declares as its initial memory. */
const INITIAL_PAGES = 512
/** Bytes of the module's scratch memory in a step. */
const TEMP_BYTES = 16 << 20
/** The most contact events of one step. */
export const EVENTS = 4096
/** The budget each bit of `jolt_update_error` names. */
const UPDATE_ERRORS = ['bodyPairs and contactConstraints', 'bodyPairs', 'contactConstraints']

const listed = (count: number, at: (i: number) => number) =>
  count ? Array.from({ length: count }, (_, i) => at(i) >>> 0) : []

export type JoltModule = Awaited<ReturnType<typeof openJolt>>

/**
 * A running Jolt module of `bytes`, stepped by the thread that calls it, in a memory that cannot
 * grow past the budget. It has no glue: its memory, a growth notice and a clock are given here.
 */
export async function openJolt(
  bytes: BufferSource,
  budget: JoltBudget,
  settings: { step: number; restitutionThreshold: number; penetrationSlop: number },
) {
  const maximum = Math.floor(budget.memoryBytes / PAGE)
  if (maximum < INITIAL_PAGES)
    throw new RangeError(`memoryBytes is below the module's own ${INITIAL_PAGES * PAGE}`)
  const memory = new WebAssembly.Memory({ initial: INITIAL_PAGES, maximum })
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { memory, emscripten_notify_memory_growth: () => 0 },
    wasi_snapshot_preview1: {
      clock_time_get(_id: number, _precision: bigint, at: number) {
        new BigUint64Array(memory.buffer, at, 1)[0] = BigInt(Math.round(performance.now() * 1e6))
        return 0
      },
    },
  })
  const jolt = instance.exports as unknown as JoltExports
  const digest = jolt.jolt_layout_digest?.()
  if (digest === undefined || digest >>> 0 !== LAYOUT_DIGEST)
    throw new Error('The Jolt module was built from another word layout than this package.')
  jolt._initialize()
  const { bodies, bodyPairs, contactConstraints } = budget,
    { step, restitutionThreshold } = settings
  const refused = jolt.jolt_init(
    bodies,
    bodyPairs,
    contactConstraints,
    TEMP_BYTES,
    1,
    step,
    restitutionThreshold,
  )
  if (refused) throw new Error('The Jolt module did not start.')
  const buffer = (which: number, words: number) => {
    const at = jolt.jolt_buffer(which, words)
    if (!at) throw new RangeError('memoryBytes is too little for the bodies and the commands')
    return at
  }
  let commandWords = 1024,
    commands = buffer(0, commandWords),
    stepSeconds = step
  const poses = buffer(1, bodies * POSE_WORDS)
  const events = buffer(2, EVENTS * EVENT_WORDS)
  jolt.jolt_penetration_slop(settings.penetrationSlop)
  const opened = {
    /** The module's whole C API and its memory, for what this package has no page for. */
    exports: instance.exports,
    memory,
    /** Makes room for `count` command words, or throws with none left: the old room is gone. */
    reserve(count: number) {
      if (count <= commandWords) return
      commandWords = 0
      commands = buffer(0, count)
      commandWords = count
    },
    /** Runs `words`, then one step of `seconds`, or none for 0; answers the pose records it wrote,
     *  valid until the next call. */
    step(words: Uint32Array, seconds: number) {
      opened.reserve(words.length)
      new Uint32Array(memory.buffer, commands, words.length).set(words)
      if (seconds && seconds !== stepSeconds) {
        if (jolt.jolt_fixed_step(seconds)) throw new RangeError(`a step of ${seconds} s`)
        stepSeconds = seconds
      }
      const count = jolt.jolt_step(words.length, seconds, 1) >>> 0
      if (count === 0xffffffff)
        throw new Error(`Jolt: ${MODULE_ERROR[jolt.jolt_error()] ?? 'unknown'} in a command.`)
      return new Uint32Array(memory.buffer, poses, count * POSE_WORDS)
    },
    /** The engine ids of the bodies whose shape the last step refused. */
    refused: () => listed(jolt.jolt_refused_count(), jolt.jolt_refused),
    /** Those it left at no finite place: taken out of the world. */
    diverged: () => listed(jolt.jolt_diverged_count(), jolt.jolt_diverged),
    /** The contact events of the last step, valid until the next call. */
    events: () => new Uint32Array(memory.buffer, events, jolt.jolt_event_count() * EVENT_WORDS),
    /** The enters the last step had no room for. */
    droppedEvents: () => jolt.jolt_dropped_events(),
    /** The leaves the last step had no room for: the next writes them. */
    owedLeaves: () => jolt.jolt_owed_leaves(),
    /** The first body a ray or a swept shape meets, as a hit's words; none when it meets none. */
    cast(query: Uint32Array) {
      const at = jolt.jolt_cast_buffer(1)
      new Uint32Array(memory.buffer, at, CAST_WORDS).set(query)
      // Before the view: the memory may grow in the call, which would leave the view empty.
      const found = jolt.jolt_cast(1)
      const hit = new Uint32Array(memory.buffer, found, HIT_WORDS).slice()
      return hit[0] === NO_INDEX ? undefined : hit
    },
    /** The engine ids of the bodies a shape overlaps. */
    overlap(query: Uint32Array) {
      new Uint32Array(memory.buffer, jolt.jolt_overlap_buffer(), OVERLAP_WORDS).set(query)
      const count = jolt.jolt_overlap(),
        hits = new Uint32Array(memory.buffer, jolt.jolt_overlap_hits(), count * OVERLAP_HIT_WORDS)
      return Array.from({ length: count }, (_, k) => hits[k * OVERLAP_HIT_WORDS])
    },
    /** The triangles of the cooked shape `handle` (`OP.restore`), nine floats each, in metres in its
     *  own frame; none when the handle is unknown. */
    shapeTriangles(handle: number) {
      const count = jolt.jolt_shape_triangles(handle),
        corners = new Float32Array(memory.buffer, jolt.jolt_shape_triangle_buffer(), count * 9).slice()
      jolt.jolt_shape_triangles_release()
      return corners
    },
    /** The budgets the last step's collision ran out of. */
    overflow() {
      const bits = jolt.jolt_update_error()
      return bits ? UPDATE_ERRORS.filter((_, bit) => bits & (1 << bit)) : []
    },
  }
  return opened
}
