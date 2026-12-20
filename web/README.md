# trillion3d-physics

Physics by role for the web. Each body names a role, such as `prop` or `debris`. A router picks
the engine that runs the body. The engine is Jolt Physics in WebAssembly, or debris stepped on the
GPU.

## Install

```sh
npm install trillion3d-physics
```

- The package needs Node 22.18 or newer (`engines`), or a browser that runs WebAssembly.
- GPU debris need a browser with WebGPU. The host gives the GPU device.
- To type the GPU device, install `@webgpu/types` 0.1.60 or newer. This peer dependency is
  optional.

## Example

```ts
import { createPhysics } from 'trillion3d-physics'

const physics = await createPhysics()
physics.add({ motion: 'static', shape: { type: 'box', halfExtents: [20, 1, 20] }, position: [0, -1, 0] })
const ball = physics.add({ shape: { type: 'sphere', radius: 0.3 }, position: [0, 3, 0] })

for (let k = 0; k < 180; k++) physics.step() // one step is 1/60 s
console.log(physics.pose(ball)) // { position, rotation, exact }

physics.dispose()
```

- `createPhysics` reads `joltPhysics.wasm` from the package. To load the file yourself, pass its
  bytes as `wasm`.
- `add` answers the id of the body. A body is `dynamic` and has the role `prop` by default.
- `step(seconds)` runs one fixed step. Give it the same value each time.
- `pose(id)` answers the position (metres) and the rotation (unit quaternion `x, y, z, w`).
- `exact` is `false` when the body flies on the GPU. The pose is then its start place.

## GPU debris

Give the role `debris` to small bodies. Give your own WebGPU device to `createPhysics`:

```ts
const physics = await createPhysics({
  gpu: device, // your GPUDevice: the package never opens or closes one
  debris: 16384, // most debris at once on the GPU
  onFallback: ({ driver, reason }) => console.warn(driver, reason),
})
physics.add({ role: 'debris', shape: { type: 'box', halfExtents: [0.1, 0.1, 0.1] }, position: [0, 5, 0] })
```

- Without a `gpu` device, Jolt runs the debris. `onFallback` tells you the reason once.
- Jolt also takes the debris when the device is lost. It takes them too when the GPU cannot meet
  a static shape.
- `physics.gpuDebris` shows where the GPU holds the debris. It is `undefined` without a device.
- Debris meet the static world only. They do not meet each other.

## Entry points

| Import | Content |
|---|---|
| `trillion3d-physics` | `createPhysics`, `createWorld`, `CHANNEL`, `ROLES`, `route`, `UnservedRoleError`, and the types |
| `trillion3d-physics/jolt` | The Jolt driver, its raw command words and layout constants |
| `trillion3d-physics/debris-gpu` | The GPU debris driver and its record layout |
| `trillion3d-physics/debris-gpu/worker` | `staticTree` and its types, with no WebGPU code, for a worker |
| `trillion3d-physics/joltPhysics.wasm` | The Jolt module file |

## Limits

- The facade accepts only the roles `prop` and `debris`. It refuses `character`, `ragdoll`,
  `vehicle`, `wall`, `cloth`, `hair` and `crowd`.
- Raw command words reach the refused roles through `trillion3d-physics/jolt`.
- GPU debris take the shapes box, sphere and capsule.
- Jolt runs on the calling thread. The package starts no worker.
- A `debris` body takes no `setVelocity`, `impulse`, `teleport` or `moveTo`.
- This page gives no speed figure. The repository README states the measured numbers and their
  conditions.

## Documentation

- [Full README](https://github.com/pasquelin/Trillion3D-Physics/blob/main/README.md)
- [The web package, step by step](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/web.md)
- [Roles](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/roles.md)
- [Architecture](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/architecture.md)

## Licence

MIT. See [LICENSE](https://github.com/pasquelin/Trillion3D-Physics/blob/main/LICENSE). Jolt Physics is MIT too. Its notice ships in the package as `THIRD_PARTY_NOTICES.md`.

Site: [www.trillion3d.com](https://www.trillion3d.com).
