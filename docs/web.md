# The web package

The package `trillion3d-physics` is in `web/`. It is TypeScript. It runs Jolt Physics as a
WebAssembly module, and debris on the host's GPU when the host gives a device.

**State today:**

- The package is not published on npm. Build it from a clone.
- The facade handles the roles `prop` and `debris`. Other roles are refused ([roles.md](roles.md)).
- Jolt runs on the calling thread. The package does not start a worker.
- No browser has loaded the package yet. The GPU proof passes from this repository, in Node on an Apple M2 Max.

## Build

1. Build the Jolt module: [README, "The web module"](../README.md#the-web-module).
2. Run these commands in `web/`:

```sh
npm install
npm run check        # roles and WGSL files up to date, then the type check
npm run build        # writes web/build/
npm test             # unit tests, on the Jolt module in web/build
```

- `npm run build` copies `joltPhysics.wasm`, `LICENSE` and `THIRD_PARTY_NOTICES.md` into `web/build/`.
- `npm test` needs `web/build/joltPhysics.wasm`.
- `npm run test:gpu` runs the GPU tests. They need a WebGPU device (the `webgpu` dev package).
- The CI runs `build`, `check` and `test`. It has no GPU, so it does not run `test:gpu`.

## Entry points

| Import | What it gives |
|---|---|
| `trillion3d-physics` | `createPhysics`, `createWorld`, `ROLES`, `route`, `UnservedRoleError`, the types |
| `trillion3d-physics/jolt` | the Jolt driver, `CommandWriter`, `OP` and the other layout constants, `openJolt` |
| `trillion3d-physics/debris-gpu` | the GPU debris driver, its record layout and its WGSL program |
| `trillion3d-physics/joltPhysics.wasm` | the Jolt module file |

## Create a world

`createPhysics(options)` answers a promise of a world.

```ts
import { createPhysics } from 'trillion3d-physics'

const physics = await createPhysics()
```

Without options, the package reads `joltPhysics.wasm` beside its own code. In Node it reads the
file. In a browser it calls `fetch`. Pass `wasm` (the bytes of the module) to load it yourself.

| Option | Meaning | Default |
|---|---|---|
| `wasm` | the bytes of `joltPhysics.wasm` | the packaged file |
| `gravity` | `[x, y, z]`, m/s² | `[0, -9.8, 0]` |
| `bodies` | most bodies in Jolt at once | 16,384 |
| `memoryBytes` | most memory of the Jolt module | 128 MiB |
| `bodyPairs`, `contactConstraints` | contact budgets of one step | 65,536 and 32,768 |
| `onWarning` | told once per message when a step loses something | none |
| `gpu` | the host's `GPUDevice`, which the host keeps | none |
| `debris` | most debris at once on the GPU | 16,384 |
| `onFallback` | told when bodies do not run where their role prefers | none |

The library never opens a GPU device. It uses the one you give, and never closes it.

## Add bodies

`physics.add(body)` answers the id of the body. An id is never given twice.

```ts
physics.add({ motion: 'static', shape: { type: 'box', halfExtents: [20, 1, 20] }, position: [0, -1, 0] })
const ball = physics.add({ shape: { type: 'sphere', radius: 0.3 }, position: [0, 3, 0] })
```

| Field | Meaning | Default |
|---|---|---|
| `shape` | `box` (`halfExtents`), `sphere` (`radius`), `capsule` (`halfHeight`, `radius`, upright along y), `mesh` (`positions`, `indices`), `heightField` (`samples`, `scale`, `heights`, `holes`) | required |
| `position` | metres | required |
| `role` | picks the driver | `prop` |
| `motion` | `static` or `dynamic` | `dynamic` |
| `rotation` | unit quaternion `x, y, z, w` | identity |
| `linear`, `angular` | start speed, m/s and rad/s | zero |
| `asleep` | start at rest | `false` |
| `mass` | kg; left out, `density` times the volume | from density |
| `density` | kg/m³ | 1000 |
| `friction`, `restitution` | contact values | 0.7 and 0.3 |
| `gravityScale` | factor on gravity | 1 |
| `damping` | speed lost a second, `[linear, angular]` | `[0.01, 0]` |
| `maxAngularVelocity` | rad/s | 20 pi |
| `continuous` | swept along its move, so it passes through nothing | `false` |

`mesh` and `heightField` are static. The package copies them: a later write to your arrays moves
nothing. A bad field throws a `RangeError` that names the field.

`physics.remove(id)` takes a body out. An unknown id throws a `RangeError`.

## Step and read poses

```ts
for (let k = 0; k < 180; k++) physics.step() // 1/60 s by default
const { position, rotation, exact } = physics.pose(ball)
```

- `physics.step(seconds)` runs one fixed step of every driver. The default is 1/60 s.
- `physics.pose(id)` answers `{ position, rotation, exact }`. `position` is in metres. `rotation` is
  a unit quaternion `x, y, z, w`.
- `exact` is `true` when the body is at that place now. A body flying on the GPU gives its start
  place with `exact: false`.
- Call `step` with the same value each time. A new value makes the Jolt module change its step.

## Act on a body

| Call | Effect |
|---|---|
| `physics.setVelocity(id, linear, angular?)` | sets the speed, m/s, and the spin, rad/s |
| `physics.impulse(id, impulse, point?)` | adds an impulse, N·s, at the centre of mass or at a world point |
| `physics.teleport(id, position, rotation?)` | puts the body elsewhere, its speed kept |

These calls work on a `prop`. A `debris` body takes none of them, on the GPU or in Jolt. The call
throws an `Error`.

## Draw debris in flight

While a GPU body flies, `pose` gives only its start place. To draw it, read the GPU records.
`physics.gpuDebris` is `undefined` without a GPU driver.

```ts
const debris = physics.gpuDebris
if (debris) {
  const slot = debris.slotOf(id) // undefined when the GPU driver does not hold this body
  const records: GPUBuffer = debris.records
}
```

- `records` is a storage buffer on the host's device. The step writes it each frame. It needs no read.
- Each body takes `DEBRIS_BODY_FLOATS` (36) floats, 144 bytes, at `slot * 144`.
- `DEBRIS_AT` names the offsets in a record: `position`, `rotation`, `linear`, `angular`, `state` and
  more. `DEBRIS_STATE` gives `empty`, `awake` and `asleep`. Both come from
  `trillion3d-physics/debris-gpu`.
- Bind `records` in your own render pass on the same device. The WGSL text of a record is
  `DEBRIS_BODY_WGSL` in `drivers/debris-gpu/debrisLayout.ts`.
- A body that fell back to Jolt has no slot. Read its `pose`, which is exact.

## When the GPU is missing or lost

The router tries the GPU driver first for `debris`. It uses Jolt when the GPU driver cannot take
the body. The game is told once per reason through `onFallback`.

| Case | When it shows |
|---|---|
| No `gpu` option | at the first `add` of a debris body: `the host gave no GPU device` |
| The GPU driver fails to start | at the first `add` of a debris body: the error message is the reason |
| A debris shape other than box, sphere, capsule | at `add`, for that body only |
| The GPU driver is full | at `add`, for that body only |
| A static shape with no exact triangles (sphere, capsule) | the GPU driver stops; all debris go to Jolt |
| The device is lost while it runs | at the next `step`; all debris go to Jolt |

```ts
const physics = await createPhysics({
  gpu: device,
  onFallback: ({ driver, reason, moved, dropped }) => {
    console.warn(`${driver} left: ${reason}`, moved.length, 'moved', dropped.length, 'dropped')
  },
})
```

- `moved` lists the ids that went on in Jolt, from their last known state. A body that was flying
  restarts from the last state the package read back, up to a quarter of a second old.
- `dropped` lists the ids no other driver could take. Those bodies are gone.
- A lost device is final. A stop caused by a static shape ends when you remove that static body. New debris then go to the GPU again.

## Errors

| Error | Cause |
|---|---|
| `UnservedRoleError` | no driver serves the body. It has `role` and `drivers` (each driver with its reason). |
| `RangeError` | a bad field, an unknown id, a static debris, a mesh with no area, an unknown role, a bad step |
| `Error` | `impulse`, `setVelocity` or `teleport` on a `debris` body |
| `Error` | the Jolt module was built from another word layout than the package |
| `Error` | `Jolt: <code> in a command.` after a raw command the module refuses |

`onWarning` reports, once per message: a budget that Jolt ran out of, a body Jolt lost at a place
that is no finite number, and a shape Jolt refused in a step.

## Raw commands

`physics.jolt` is the Jolt driver. Use it for roles that have no facade yet.
See [roles.md](roles.md#the-raw-command-route).

## Free the world

`physics.dispose()` frees the drivers and the GPU resources the library made. It never closes
the device you gave. The Jolt module's memory goes with its last reference.
