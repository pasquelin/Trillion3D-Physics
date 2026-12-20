// What the tests of the debris driver run: a driver over a device that steps on the processor.
import { bodyFrom, type BodyOptions, type Shape } from '../../web/src/body.ts'
import { STEP } from '../../web/src/settings.ts'
import { createDebrisDriver, type DebrisDriverOptions } from './debrisDriver.ts'
import { fakeDevice } from './fakeDevice.fixture.ts'

export const ball = (more: Partial<BodyOptions> = {}) =>
  bodyFrom({
    ...{ role: 'debris', shape: { type: 'sphere', radius: 0.2 }, position: [0, 1, 0] },
    ...{ restitution: 0, ...more },
  })
export const still = (shape: Shape, position = [0, -1, 0]) =>
  bodyFrom({ motion: 'static', shape, position })
export const floor = still({ type: 'box', halfExtents: [5, 1, 5] })

export async function opened(options: Partial<DebrisDriverOptions> = {}) {
  const gpu = fakeDevice()
  return { gpu, driver: await createDebrisDriver({ device: gpu.device, capacity: 4, ...options }) }
}
type Opened = Awaited<ReturnType<typeof opened>>
export async function steps({ gpu, driver }: Opened, count: number) {
  for (let k = 0; k < count; k++) {
    driver.step(STEP)
    if (gpu.counts.reads) await gpu.land()
  }
}
