import {
  DEBRIS_AT,
  DEBRIS_BODY_FLOATS,
  DEBRIS_STATE,
  DEBRIS_STEP_AT,
  DEBRIS_STEP_FLOATS,
} from './debrisLayout.ts'
import { DEBRIS_GROUP, DEBRIS_STEP_PROGRAM } from './debrisStepWgsl.ts'
import { createStaticStore, mostBytes } from './staticStore.ts'

/** The constants every step of a world reads. */
export type DebrisWorldStep = {
  gravity: ArrayLike<number>
  dt: number
  /** Landing speed under which nothing bounces, m/s. */
  bounceFrom: number
  slop: number
  /** What is simulated (`debrisViewWgsl.ts`), the eye from the origin. */
  view: { eye: readonly number[]; facing: readonly number[]; halfCone: number; range: number }
}

/** Why `device` cannot hold `bodies` debris, or none. */
export function debrisRefusal(device: Pick<GPUDevice, 'limits'>, bodies: number) {
  const most = mostBytes(device),
    bytes = 4 * DEBRIS_BODY_FLOATS * bodies
  if (bytes > most) return `the bodies take ${bytes} bytes, the device binds ${most}`
  if (Math.ceil(bodies / DEBRIS_GROUP) > device.limits.maxComputeWorkgroupsPerDimension)
    return `${bodies} bodies are more workgroups than the device runs at once`
  return undefined
}

export type DebrisGpu = Awaited<ReturnType<typeof createDebrisGpu>>

/**
 * Room for `capacity` debris on `device`, its kernel compiled off the thread. `encode` adds one
 * fixed step to an open compute pass, the same group and the same parameters at each: nothing is
 * made nor sent a step, whatever the bodies.
 */
export async function createDebrisGpu(device: GPUDevice, capacity: number) {
  const refusal = debrisRefusal(device, capacity)
  if (refusal) throw new RangeError(refusal)
  const label = 'Trillion3D debris'
  const module = device.createShaderModule({ label, code: DEBRIS_STEP_PROGRAM })
  const [pipeline, shifting] = await Promise.all(
    ['stepDebris', 'shiftDebris'].map((entryPoint) =>
      device.createComputePipelineAsync({ label, layout: 'auto', compute: { module, entryPoint } }),
    ),
  )
  const { STORAGE, UNIFORM, COPY_DST, COPY_SRC } = GPUBufferUsage
  const made = (what: string, size: number, usage: number) =>
    device.createBuffer({ label: `${label} ${what}`, size, usage: usage | COPY_DST })
  const step = made('step', 4 * DEBRIS_STEP_FLOATS, UNIFORM),
    bodies = made('bodies', 4 * DEBRIS_BODY_FLOATS * capacity, STORAGE | COPY_SRC)
  const statics = createStaticStore(device)
  const entry = (buffer: GPUBuffer, binding: number) => ({ binding, resource: { buffer } })
  const shiftGroup = device.createBindGroup({
      ...{ label, layout: shifting.getBindGroupLayout(0) },
      entries: [entry(step, 0), entry(bodies, 3)],
    }),
    words = new Float32Array(DEBRIS_STEP_FLOATS)
  let group: GPUBindGroup,
    groups = 0
  /** Sends the step's parameters, for the first `count` records. */
  function sendStep(count: number) {
    words[DEBRIS_STEP_AT.count] = count
    groups = Math.ceil(count / DEBRIS_GROUP)
    device.queue.writeBuffer(step, 0, words)
  }
  return {
    /** The bodies' records (`DEBRIS_AT`), as the last step left them: a host draws from them. */
    bodies,
    /** The static bodies: what is added or taken out is met from the next `sendWorld`. */
    statics,
    /** Sends the static world to the next steps, its places from `origin`. A `RangeError` where the
     *  device has no room. */
    sendWorld(origin: readonly number[]) {
      statics.send(origin)
      const { nodes, triangles, worldNodes, bodies: staticBodies } = statics.buffers()
      group = device.createBindGroup({
        label,
        layout: pipeline.getBindGroupLayout(0),
        entries: [step, nodes, triangles, bodies, worldNodes, staticBodies].map(entry),
      })
    },
    /** What the next steps read: their constants, and the first `count` records. */
    setStep({ gravity, dt, bounceFrom, slop, view }: DebrisWorldStep, count: number) {
      words.set([gravity[0], gravity[1], gravity[2], dt])
      words[DEBRIS_STEP_AT.bounceFrom] = bounceFrom
      words[DEBRIS_STEP_AT.slop] = slop
      const cone = view.halfCone > 0
      words[DEBRIS_STEP_AT.sinHalf] = cone ? Math.sin(view.halfCone) : 0
      words[DEBRIS_STEP_AT.cosHalf] = cone ? Math.cos(view.halfCone) : 0
      words.set([...view.eye, view.range, ...view.facing], DEBRIS_STEP_AT.eye)
      sendStep(count)
    },
    /** Takes `by` from the place of the first `count` records, in a submit of its own. */
    shift(by: readonly number[], count: number) {
      words.set(by, DEBRIS_STEP_AT.shift)
      sendStep(count)
      const encoder = device.createCommandEncoder({ label }),
        pass = encoder.beginComputePass({ label })
      pass.setPipeline(shifting)
      pass.setBindGroup(0, shiftGroup)
      pass.dispatchWorkgroups(groups)
      pass.end()
      device.queue.submit([encoder.finish()])
    },
    /** Sends `records` (`writeDebris`) from record `slot` on. */
    write(slot: number, records: Float32Array<ArrayBuffer>) {
      device.queue.writeBuffer(bodies, 4 * DEBRIS_BODY_FLOATS * slot, records)
    },
    /** Wakes the body at `slot`, its place and its speed as they are, its clock of stillness at 0:
     *  else one contact left, a wall's, would have it sleep again at once with no ground. */
    wake(slot: number) {
      const put = (field: number, value: number) =>
        device.queue.writeBuffer(
          bodies,
          4 * (DEBRIS_BODY_FLOATS * slot + field),
          new Float32Array([value]),
        )
      put(DEBRIS_AT.still, 0)
      put(DEBRIS_AT.state, DEBRIS_STATE.awake)
    },
    encode(pass: GPUComputePassEncoder) {
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.dispatchWorkgroups(groups)
    },
    dispose() {
      for (const one of [step, bodies]) one.destroy()
      statics.dispose()
    },
  }
}
