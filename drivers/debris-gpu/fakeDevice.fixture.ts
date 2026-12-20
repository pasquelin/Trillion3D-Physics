// A GPU device that is none: its buffers are memory, and a dispatch of the debris step runs the
// shipped program on the processor (`stepOver`). It is lost when the test says so, and a read of it
// lands when the test lets it.
import { stepOver } from './debrisRun.fixture.ts'

type Memory = { size: number; bytes: ArrayBuffer; mapState: string }
type Bound = { binding: number; resource: { buffer: Memory } }[]

export function fakeDevice() {
  Object.assign(globalThis, {
    GPUBufferUsage: {
      ...{ MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 },
    },
    GPUMapMode: { READ: 1 },
  })
  let lose!: (info: { message: string }) => void
  const lost = new Promise<{ message: string }>((resolve) => (lose = resolve))
  const counts = { dispatches: 0, writes: 0, bytes: 0, reads: 0 }
  let reads: (() => void)[] = []

  const makeBuffer = ({ size }: { size: number }) => {
    const buffer = {
      ...{ size, bytes: new ArrayBuffer(size), mapState: 'unmapped' },
      mapAsync() {
        buffer.mapState = 'pending'
        counts.reads++
        return new Promise<void>((resolve) => {
          reads.push(() => {
            buffer.mapState = 'mapped'
            resolve()
          })
        })
      },
      getMappedRange: (at: number, length: number) => buffer.bytes.slice(at, at + length),
      unmap: () => (buffer.mapState = 'unmapped'),
      destroy() {},
    }
    return buffer
  }
  const NONE = new ArrayBuffer(0)
  function dispatch(entryPoint: string, entries: Bound) {
    const bytes = (binding: number) =>
      entries.find((one) => one.binding === binding)?.resource.buffer.bytes ?? NONE
    const world = {
      ...{ nodes: bytes(1), triangles: bytes(2) },
      ...{ worldNodes: bytes(4), bodies: bytes(5) },
    }
    const records = new Float32Array(bytes(3)),
      run = stepOver(world, records, new Float32Array(bytes(0)))
    if (entryPoint === 'shiftDebris') run.shift()
    else {
      counts.dispatches++
      run.step(1)
    }
    records.set(run.records())
  }
  const device = {
    limits: {
      ...{ maxStorageBufferBindingSize: 1 << 27, maxBufferSize: 1 << 28 },
      maxComputeWorkgroupsPerDimension: 65535,
    },
    lost,
    createShaderModule: () => ({}),
    createComputePipelineAsync: async ({ compute }: GPUComputePipelineDescriptor) => ({
      ...{ getBindGroupLayout: () => ({}), entryPoint: compute.entryPoint! },
    }),
    createBindGroup: ({ entries }: { entries: Bound }) => entries,
    createBuffer: makeBuffer,
    createCommandEncoder() {
      const work: (() => void)[] = []
      let bound: Bound, entryPoint: string
      return {
        beginComputePass: () => ({
          setPipeline: (pipeline: { entryPoint: string }) =>
            void (entryPoint = pipeline.entryPoint),
          setBindGroup: (_: number, entries: Bound) => (bound = entries),
          dispatchWorkgroups: () => work.push(() => dispatch(entryPoint, bound)),
          end() {},
        }),
        copyBufferToBuffer(from: Memory, at: number, to: Memory, into: number, length: number) {
          work.push(() =>
            new Uint8Array(to.bytes).set(new Uint8Array(from.bytes.slice(at, at + length)), into),
          )
        },
        finish: () => work,
      }
    },
    queue: {
      writeBuffer(buffer: Memory, at: number, data: ArrayBuffer | Float32Array) {
        counts.writes++
        const bytes = ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data)
        counts.bytes += bytes.length
        new Uint8Array(buffer.bytes).set(bytes, at)
      },
      submit(lists: (() => void)[][]) {
        for (const list of lists) for (const run of list) run()
      },
    },
  }
  return {
    device: device as unknown as GPUDevice,
    /** What the driver asked of it. */
    counts,
    /** Lets every read asked so far land. */
    async land() {
      for (const read of reads.splice(0)) read()
      await new Promise(setImmediate)
    },
    async lose(message: string) {
      reads = []
      lose({ message })
      await new Promise(setImmediate)
    },
  }
}
