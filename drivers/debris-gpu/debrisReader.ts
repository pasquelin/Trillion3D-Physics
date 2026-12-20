import { DEBRIS_BODY_FLOATS } from './debrisLayout.ts'

/**
 * Reads the bodies' records back without ever holding a step: a copy is asked, and `landed` hears it
 * some steps later, one at a time. `copies` counts those asked: a record written since copy `n` was
 * asked is not in it.
 */
export function createDebrisReader(
  device: GPUDevice,
  bodies: GPUBuffer,
  landed: (records: Float32Array, copy: number) => void,
) {
  const staging = device.createBuffer({
    label: 'Trillion3D debris read',
    size: bodies.size,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  })
  let copies = 0,
    waiting = false,
    asked = 0
  return {
    copies: () => copies,
    /** Adds the copy of the first `count` records to `encoder`, unless one is under way: whether it
     *  did. */
    copy(encoder: GPUCommandEncoder, count: number) {
      if (waiting) return false
      asked = 4 * DEBRIS_BODY_FLOATS * count
      encoder.copyBufferToBuffer(bodies, 0, staging, 0, asked)
      waiting = true
      copies++
      return true
    },
    /** Asks the copy just submitted for its bytes. */
    read() {
      if (!waiting || staging.mapState !== 'unmapped') return
      const copy = copies
      staging.mapAsync(GPUMapMode.READ, 0, asked).then(
        () => {
          landed(new Float32Array(staging.getMappedRange(0, asked)), copy)
          staging.unmap()
          waiting = false
        },
        // The device is lost or the driver disposed of: what was read last stays the last known.
        () => {},
      )
    },
    dispose: () => staging.destroy(),
  }
}
