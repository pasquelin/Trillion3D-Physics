// A real GPU device in Node, through Dawn: for the GPU proofs alone.
import { create, globals } from 'webgpu'

export async function openDawn() {
  Object.assign(globalThis, globals)
  const adapter = await create([]).requestAdapter()
  if (!adapter) throw new Error('no WebGPU adapter')
  const device = await adapter.requestDevice(),
    errors: string[] = []
  device.addEventListener('uncapturederror', ({ error }) => errors.push(error.message))
  return {
    device,
    /** What the device refused, in its words. */
    errors,
    async readBuffer(buffer: GPUBuffer) {
      const usage = GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        staging = device.createBuffer({ size: buffer.size, usage }),
        encoder = device.createCommandEncoder()
      encoder.copyBufferToBuffer(buffer, 0, staging, 0, buffer.size)
      device.queue.submit([encoder.finish()])
      await staging.mapAsync(GPUMapMode.READ)
      const copy = staging.getMappedRange().slice(0)
      staging.destroy()
      return copy
    },
  }
}
