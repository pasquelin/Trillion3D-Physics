import {
  DEBRIS_AT,
  DEBRIS_BODY_FLOATS,
  DEBRIS_STATE,
  DEBRIS_STEP_FLOATS,
  STATIC_NODE_WORDS,
  STATIC_TRIANGLE_FLOATS,
} from './debrisLayout.ts'
import { DEBRIS_GROUP, DEBRIS_STEP_PROGRAM } from './debrisStepWgsl.ts'
import type { StaticWords } from './staticWorld.ts'

/** The constants every step of a world reads. */
export type DebrisWorldStep = {
  gravity: ArrayLike<number>
  dt: number
  /** Landing speed under which nothing bounces, m/s. */
  bounceFrom: number
  slop: number
}

/** Why `device` cannot hold `bodies` debris over `world`, or none. */
export function debrisRefusal(
  device: Pick<GPUDevice, 'limits'>,
  bodies: number,
  world: Pick<StaticWords, 'nodeCount' | 'triangleCount'>,
) {
  const most = Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize)
  const asked = {
    bodies: 4 * DEBRIS_BODY_FLOATS * bodies,
    'static nodes': 4 * STATIC_NODE_WORDS * world.nodeCount,
    'static triangles': 4 * STATIC_TRIANGLE_FLOATS * world.triangleCount,
  }
  for (const [what, bytes] of Object.entries(asked))
    if (bytes > most) return `the ${what} take ${bytes} bytes, the device binds ${most}`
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
  const refusal = debrisRefusal(device, capacity, { nodeCount: 1, triangleCount: 1 })
  if (refusal) throw new RangeError(refusal)
  const label = 'Trillion3D debris'
  const pipeline = await device.createComputePipelineAsync({
    label,
    layout: 'auto',
    compute: {
      module: device.createShaderModule({ label, code: DEBRIS_STEP_PROGRAM }),
      entryPoint: 'stepDebris',
    },
  })
  const { STORAGE, UNIFORM, COPY_DST, COPY_SRC } = GPUBufferUsage
  const made = (what: string, size: number, usage: number) =>
    device.createBuffer({ label: `${label} ${what}`, size, usage: usage | COPY_DST })
  const step = made('step', 4 * DEBRIS_STEP_FLOATS, UNIFORM),
    bodies = made('bodies', 4 * DEBRIS_BODY_FLOATS * capacity, STORAGE | COPY_SRC)
  let world: GPUBuffer[] = [],
    group: GPUBindGroup,
    groups = 0
  return {
    /** The bodies' records (`DEBRIS_AT`), as the last step left them: a host draws from them. */
    bodies,
    /** The static world the next steps meet. */
    setWorld(words: StaticWords) {
      const refusal = debrisRefusal(device, capacity, words)
      if (refusal) throw new RangeError(refusal)
      for (const buffer of world) buffer.destroy()
      world = [words.nodes, words.triangles].map((data, k) => {
        const buffer = made(k ? 'static triangles' : 'static nodes', data.byteLength, STORAGE)
        device.queue.writeBuffer(buffer, 0, data)
        return buffer
      })
      group = device.createBindGroup({
        label,
        layout: pipeline.getBindGroupLayout(0),
        entries: [step, ...world, bodies].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      })
    },
    /** What the next steps read: their constants, and the first `count` records. */
    setStep({ gravity, dt, bounceFrom, slop }: DebrisWorldStep, count: number) {
      const words = new Float32Array(DEBRIS_STEP_FLOATS)
      words.set([gravity[0], gravity[1], gravity[2], dt, count, bounceFrom, slop])
      device.queue.writeBuffer(step, 0, words)
      groups = Math.ceil(count / DEBRIS_GROUP)
    },
    /** Sends `records` (`writeDebris`) from record `slot` on. */
    write(slot: number, records: Float32Array<ArrayBuffer>) {
      device.queue.writeBuffer(bodies, 4 * DEBRIS_BODY_FLOATS * slot, records)
    },
    /** Wakes the body at `slot`, its place and its speed as they are. */
    wake(slot: number) {
      const at = 4 * (DEBRIS_BODY_FLOATS * slot + DEBRIS_AT.state)
      device.queue.writeBuffer(bodies, at, new Float32Array([DEBRIS_STATE.awake]))
    },
    encode(pass: GPUComputePassEncoder) {
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.dispatchWorkgroups(groups)
    },
    dispose() {
      for (const buffer of [step, bodies, ...world]) buffer.destroy()
    },
  }
}
