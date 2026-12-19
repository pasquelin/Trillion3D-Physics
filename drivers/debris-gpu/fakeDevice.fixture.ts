// A GPU device that is none: its buffers are memory, and a dispatch of the debris step runs the
// shipped program on the processor (`stepOver`). It is lost when the test says so, and a read of it
// lands when the test lets it.
import { stepOver } from './debrisRun.fixture.ts'

type Memory = { size: number; bytes: ArrayBuffer; mapState: string }
type Bound = { resource: { buffer: Memory } }[]

export function fakeDevice() {
  Object.assign(globalThis, {
    GPUBufferUsage: {
      ...{ MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 },
    },
    GPUMapMode: { READ: 1 },
  })
  const { promise: lost, resolve: lose } = Promise.withResolvers<{ message: string }>()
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
  function dispatch(entries: Bound) {
    counts.dispatches++
    const [step, nodes, triangles, bodies, worldNodes, staticBodies] = entries.map(
      ({ resource }) => resource.buffer.bytes,
    )
    const world = { nodes, triangles, worldNodes, bodies: staticBodies }
    const records = new Float32Array(bodies),
      run = stepOver(world, records, new Float32Array(step))
    run.step(1)
    records.set(run.records())
  }
  const device = {
    limits: {
      ...{ maxStorageBufferBindingSize: 1 << 27, maxBufferSize: 1 << 28 },
      maxComputeWorkgroupsPerDimension: 65535,
    },
    lost,
    createShaderModule: () => ({}),
    createComputePipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: ({ entries }: { entries: Bound }) => entries,
    createBuffer: makeBuffer,
    createCommandEncoder() {
      const work: (() => void)[] = []
      let bound: Bound
      return {
        beginComputePass: () => ({
          setPipeline() {},
          setBindGroup: (_: number, entries: Bound) => (bound = entries),
          dispatchWorkgroups: () => work.push(() => dispatch(bound)),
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
