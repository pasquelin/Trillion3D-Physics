# The web package

The package `trillion3d-physics` is in `web/`. It is TypeScript. It runs Jolt Physics as a
WebAssembly module, and debris on the host's GPU when the host gives a device.

**State today:**

- Install the package from npm with `npm install trillion3d-physics`. Or build it from a clone.
- The facade handles the roles `prop` and `debris`. Other roles are refused ([roles.md](roles.md)).
- Jolt runs on the calling thread. The package does not start a worker.
- The Trillion3D web engine has loaded the package in Chrome, GPU debris included. The built npm
  package has not yet been loaded alone in a browser. The GPU proof passes from this repository, in
  Node on an Apple M2 Max.

**Contents**

- [Install](#install)
- [Build](#build)
- [Entry points](#entry-points)
- [Create a world](#create-a-world)
- [Add bodies](#add-bodies)
- [Step and read poses](#step-and-read-poses)
- [Act on a body](#act-on-a-body)
- [Kinematic bodies](#kinematic-bodies)
- [Hulls and compounds](#hulls-and-compounds)
- [Contacts and sensors](#contacts-and-sensors)
- [Collision filters](#collision-filters)
- [Queries](#queries)
- [Joints](#joints)
- [Draw debris in flight](#draw-debris-in-flight)
- [When the GPU is missing or lost](#when-the-gpu-is-missing-or-lost)
- [Errors](#errors)
- [Raw commands](#raw-commands)
- [Free the world](#free-the-world)

## Install

```sh
npm install trillion3d-physics
```

It needs Node 22.18 or newer. To change the library, build it from a clone instead.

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
| `trillion3d-physics` | `createPhysics`, `createWorld`, `CHANNEL`, `ROLES`, `route`, `UnservedRoleError`, the types (`Body`, `Driver`, `Filter`, `Contact`, `Hit`, `World` and others) |
| `trillion3d-physics/jolt` | `createJoltDriver`, `JOLT_DRIVER`, `CommandWriter`, `OP` and the other layout constants, `openJolt`, `DEFAULT_BUDGET` |
| `trillion3d-physics/debris-gpu` | `createDebrisDriver`, `DEBRIS_DRIVER`, `createDebrisGpu`, `debrisRefusal`, the record layout (`DEBRIS_AT`, `DEBRIS_BODY_FLOATS`, `DEBRIS_STATE`, `DEBRIS_SHAPE`, `DEBRIS_STEP_AT`, `DEBRIS_BODY_WGSL`), `DEBRIS_STEP_PROGRAM`, `debrisShape`, `writeDebris`, `staticTriangles`, `staticTree`, `worldTree` |
| `trillion3d-physics/debris-gpu/worker` | `staticTree` and the types of its tree, with no WebGPU code, for a worker |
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

- `gravity` must be three finite numbers. Else `createPhysics` throws a `RangeError`.
- A shape too large for `memoryBytes` throws a `RangeError` at `add`. The world goes on without
  that body.

## Add bodies

`physics.add(body)` answers the id of the body. An id is never given twice.

```ts
physics.add({ motion: 'static', shape: { type: 'box', halfExtents: [20, 1, 20] }, position: [0, -1, 0] })
const ball = physics.add({ shape: { type: 'sphere', radius: 0.3 }, position: [0, 3, 0] })
```

| Field | Meaning | Default |
|---|---|---|
| `shape` | `box` (`halfExtents`), `sphere` (`radius`), `capsule` and `cylinder` (`halfHeight`, `radius`, upright along y), `hull` (`points`), `compound` (`parts`), `mesh` (`positions`, `indices`), `heightField` (`samples`, `scale`, `heights`, `holes`) | required |
| `position` | metres | required |
| `role` | picks the driver | `prop` |
| `motion` | `static`, `kinematic` or `dynamic` | `dynamic` |
| `rotation` | unit quaternion `x, y, z, w` | identity |
| `linear`, `angular` | start speed, m/s and rad/s | zero |
| `asleep` | start at rest | `false` |
| `mass` | kg; left out, `density` times the volume | from density |
| `density` | kg/m³ | 1000 |
| `friction`, `restitution` | contact values | 0.7 and 0.3 |
| `gravityScale` | factor on gravity | 1 |
| `damping` | speed lost a second, `[linear, angular]` | `[0.01, 0]` |
| `maxAngularVelocity` | rad/s | 20 pi |
| `continuous` | swept along its move, so it passes through nothing; Jolt always sweeps `debris` | `false` |
| `contacts` | the body hears its contacts ([below](#contacts-and-sensors)) | `false`, and `true` for a sensor |
| `sensor` | the body stops nothing and nothing stops it | `false` |
| `filter` | what the body stops and senses ([below](#collision-filters)) | every body stops every other |

A `mesh` is never dynamic. A `heightField` is static. It has 3 samples a side at least, a width
and a depth scale above 0, and a height scale of 0 or more.

The package copies every shape: a later write to
your arrays moves nothing. A bad field throws a `RangeError` that names the field.

`physics.remove(id)` takes a body out. An unknown id throws a `RangeError`.

## Step and read poses

```ts
for (let k = 0; k < 180; k++) physics.step() // 1/60 s by default
const { position, rotation, exact } = physics.pose(ball)
```

- `physics.step(seconds, encoder?)` runs one fixed step of every driver. The default is 1/60 s.
  `seconds` must be above 0 and finite. Else `step` throws a `RangeError` before it does anything.
  The optional `encoder` is for the GPU driver ([below](#record-the-gpu-step-in-your-own-encoder)).
- `physics.pose(id)` answers `{ position, rotation, exact }`. `position` is in metres. `rotation` is
  a unit quaternion `x, y, z, w`.
- `exact` is `true` when the body is at that place now. A body flying on the GPU gives its start
  place with `exact: false`.
- Call `step` with the same value each time. A new value makes the Jolt module change its step.

### Record the GPU step in your own encoder

By default, the GPU driver records its step in an encoder of its own and submits it. To record your
own passes after it in the same encoder, give the encoder to `step`.

```ts
const encoder = device.createCommandEncoder()
physics.step(1 / 60, encoder)
// Record your own passes in `encoder` here.
device.queue.submit([encoder.finish()])
physics.submitted()
```

- `physics.step(seconds, encoder)` records the GPU step in one compute pass of `encoder`. It submits
  nothing. The Jolt driver ignores `encoder`.
- You submit the encoder. Then you call `physics.submitted()`. Call it after each submit of an
  encoder you gave to `step`.
- The encoder must be submitted because it holds the copy of the records that the driver reads back
  to find the bodies at rest. The driver maps that copy only after `submitted()`.
- Until `submitted()`, a static body that you add or remove is not met by the GPU. The next step
  after `submitted()` meets it.
- You may record several steps in one encoder before one submit, if they have the same `seconds`.
- While a recorded step is not submitted, three calls throw an `Error`: `step` without an encoder,
  `step` with another `seconds`, and `gpuDebris.setOrigin` with a new origin.
- Without `encoder`, the driver submits its own encoder and calls `submitted` itself.
- When no debris flies, the GPU driver records nothing. `submitted()` is then still safe to call.

## Act on a body

The calls below write commands. The commands wait for the next step. When they pass 1 048 576 words,
the library runs them at once, without a step. Time does not move.

| Call | Effect |
|---|---|
| `physics.setVelocity(id, linear, angular?)` | sets the speed, m/s, and the spin, rad/s |
| `physics.impulse(id, impulse, point?)` | adds an impulse, N·s, at the centre of mass or at a world point |
| `physics.teleport(id, position, rotation?)` | puts the body elsewhere, its speed kept |
| `physics.moveTo(id, position, rotation?)` | sends a kinematic body to a place ([below](#kinematic-bodies)) |

These calls work on a `prop`. A `debris` body takes none of them, on the GPU or in Jolt. The call
throws an `Error`.

- `setVelocity` and `impulse` need a dynamic body. On a static or a kinematic body, they throw an
  `Error`: `setVelocity: a static body takes no speed`.
- `moveTo` needs a kinematic body. On another body, it throws an `Error`:
  `moveTo: a dynamic body is not kinematic`.
- `teleport` works on every `prop`.

## Kinematic bodies

A kinematic body goes where you send it. Nothing stops it. It pushes the dynamic bodies in its
way, and it carries the bodies that stand on it.

```ts
const lift = physics.add({ motion: 'kinematic', shape: { type: 'box', halfExtents: [1, 0.1, 1] }, position: [0, 0, 0] })
for (let k = 1; k <= 60; k++) {
  physics.moveTo(lift, [0, k / 60, 0]) // the next step takes it there
  physics.step()
}
```

- `moveTo(id, position, rotation?)` sets the place that the next step reaches. Without `rotation`,
  the body keeps its turn.
- `pose` shows the new place after that step, not before.
- The body then stays there. Call `moveTo` before each step to keep it moving.
- A `teleport` ends a pending `moveTo`.
- A kinematic body takes no speed at `add`: a `linear` or an `angular` that is not zero throws a `RangeError`.
- A `mesh` may be kinematic. A `heightField` may not.

## Hulls and compounds

A `hull` is the convex hull of the points you give: three numbers a point, four points or more.
A `compound` joins several shapes into one body.

```ts
const crystal: Shape = { type: 'hull', points: [-1, -1, -1, 1, -1, -1, 0, 1, 0, 0, -1, 1] }
const table: Shape = {
  type: 'compound',
  parts: [
    { shape: { type: 'box', halfExtents: [1, 0.1, 1] }, position: [0, 0.1, 0] },
    { shape: { type: 'cylinder', halfHeight: 0.5, radius: 0.2 }, position: [-0.8, -0.5, 0] },
  ],
}
physics.add({ shape: table, position: [0, 5, 0] })
```

- A part is a `box`, a `sphere`, a `capsule` or a `cylinder`. It has a `position` and a `rotation`
  in the body's frame. Both default to the body's own place and turn.
- A compound has one part at least. It holds no hull, no mesh and no other compound.
- With a `density`, matter counts twice where two parts overlap.
- Jolt builds a hull when you add it. A hull whose points lie on one line, or at one point, throws a `RangeError`:
  `Jolt refused the hull: it has no volume`. Jolt accepts a hull whose points lie in one plane.
  It makes a flat plate with two faces and no thickness.
- Jolt refuses a body's shape in a later step in a few cases. `onWarning` then tells you once:
  `Jolt refused the shape of the body 3`.

## Contacts and sensors

A body with `contacts: true` hears each body that it begins or ceases to touch. A contact is also
heard when the other body asked for it.

```ts
const zone = physics.add({ motion: 'static', sensor: true, shape: { type: 'box', halfExtents: [1, 1, 1] }, position: [0, 0, 0] })
physics.step()
for (const contact of physics.contacts()) {
  if (contact.type === 'enter') console.log(contact.a, contact.b, contact.passes, contact.impulse, contact.point)
  else console.log('leave', contact.a, contact.b)
}
```

- `physics.contacts()` gives the contacts of the last step.
- A contact is `{ type: 'enter', a, b, passes, impulse, point }` or `{ type: 'leave', a, b }`.
  `a` is the body added first.
- `impulse` is in N·s. Jolt estimates it before the step solves the contact. It is 0 when `passes`
  is `true`.
- `point` is a place where the two bodies touch, in metres. It lies on the surface of one of the two.
- `passes` is `true` when the two bodies go through each other: one is a sensor, or they sense each
  other.
- A sensor stops nothing and nothing stops it. It tells what it overlaps, dynamic or kinematic
  bodies alike.
- A body that falls asleep leaves what it touches. It enters again when it wakes.
- A body that you remove leaves what it touched. The next step tells it.
- A `debris` body with `contacts` runs in Jolt ([GPU fallback](#when-the-gpu-is-missing-or-lost)).
  A debris body without `contacts` tells none, on the GPU or in Jolt.
- A debris body takes no `sensor` and no `filter`. It throws a `RangeError`.

## Collision filters

A body is on one channel, from 0 to 63. It answers each channel by a stop, a sense or nothing.
Two bodies meet by the lesser of their two answers.

| Field of `filter` | Meaning | Default |
|---|---|---|
| `channel` | the channel the body is on | required |
| `stops` | the channels the body stops on | all, less those it senses |
| `senses` | the channels the body passes through and reports as contacts | none |

`CHANNEL` names the channels that bodies are on by default: `static` (0), `moving` (5) and
`sensor` (8). A static body is on `static`. A dynamic or kinematic body is on `moving`. A sensor is
on `sensor`. Take your own channels from 14 up.

```ts
import { CHANNEL } from 'trillion3d-physics'

const GHOST = 20
physics.add({
  shape: { type: 'sphere', radius: 0.3 },
  position: [0, 3, 0],
  contacts: true,
  filter: { channel: GHOST, stops: [CHANNEL.static], senses: [CHANNEL.moving] },
})
```

- A channel outside 0 to 63 throws a `RangeError`.
- A body that moves cannot be on `CHANNEL.static`. It throws a `RangeError`.
- Debris stop on a static body only when it is not a sensor, is on `static` and stops `moving`. This
  holds on the GPU and in Jolt.

## Queries

Queries read the bodies as they are now. They run the commands that wait, so they see what you did
since the last step.

```ts
const hit = physics.castRay([0, 10, 0], [0, -20, 0], { ignore: ball })
if (hit) console.log(hit.id, hit.fraction, hit.point, hit.normal)
const swept = physics.castShape({ type: 'sphere', radius: 0.5 }, [5, 9, 0], [0, -10, 0])
const near: number[] = physics.overlap({ type: 'box', halfExtents: [2, 0.1, 0.1] }, [0, 0.5, 0])
```

| Call | Answer |
|---|---|
| `physics.castRay(origin, travel, options?)` | the first body met by a ray, or `undefined` |
| `physics.castShape(shape, origin, travel, options?)` | the first body met by a shape that moves without a turn, or `undefined` |
| `physics.overlap(shape, position, rotation?, options?)` | the ids of the bodies that the shape overlaps, in no fixed order |

- `travel` is a vector in metres. Its length is the length of the ray. It must not be all zeros.
- A hit is `{ id, fraction, point, normal }`. `fraction` goes from 0 to 1 along `travel`. `normal`
  has length 1 and points out of the body met.
- `id` is `undefined` for a body that raw command words added. `overlap` leaves such a body out.
- `shape` is a `box`, a `sphere` or a `capsule`. Another shape throws a `RangeError`.
- `options.channels` lists the channels to meet. By default, a query meets every channel but the
  sensors'. A query never meets debris.
- `options.ignore` is the id of a body that the query passes through. It must be a `prop`.

## Joints

A joint holds a body (`a`) to another body (`b`), or to the world when `b` is left out. One of the
two bodies at least must be dynamic.

```ts
const hinge = physics.addJoint({
  type: 'hinge', a: door, b: post, point: [0, 0, 0], axis: [0, 1, 0], limits: [-1, 1],
  motor: { type: 'velocity', target: 1, maxForce: 50 },
})
physics.setMotor(hinge, { type: 'position', target: -0.5 })
physics.setMotor(hinge) // lets the hinge free
physics.removeJoint(hinge)
```

| Type | What it holds |
|---|---|
| `fixed` | every move and every turn |
| `point` | every move; every turn is free |
| `hinge` | a turn about `axis` |
| `slider` | a slide along `axis` |

- `point` and `axis` are in the world. `point` is where the bodies are joined, in metres. Place the
  bodies first: the joint holds them where they are.
- `limits` is `[least, most]`. The range must hold 0: `least` is 0 or less, `most` is 0 or more.
  The bounds are rad for a hinge (within a half turn) and m for a slider. Without `limits`, a
  hinge turns without end, and a slider slides without bound.
- `motor` is `{ type, target, maxForce? }`. `velocity` drives to a speed (rad/s or m/s).
  `position` holds a place (rad or m). Both are for `a` as seen from `b`. A `position` target of a
  hinge is within a half turn.
  Such a motor is a soft spring: a body far from its hinge swings before it settles.
- `maxForce` is in N·m for a hinge and N for a slider. Without it, the motor has no bound.
- `collide: true` lets the two bodies stop each other. By default, they go through each other.
- `addJoint` answers the id of the joint, never given twice. A joint goes with a body that you
  remove.
- `setMotor` works on a `hinge` or a `slider` only. A joint has no spring and does not break.

## Draw debris in flight

While a GPU body flies, `pose` gives only its start place. To draw it, read the GPU records.
`physics.gpuDebris` is `undefined` without a GPU driver.

```ts
import { DEBRIS_AT, DEBRIS_BODY_FLOATS, DEBRIS_STATE } from 'trillion3d-physics/debris-gpu'

const debris = physics.gpuDebris
if (debris) {
  const slot = debris.slotOf(id) // undefined when the GPU driver does not hold this body
  const records: GPUBuffer = debris.records
  const first = slot === undefined ? 0 : slot * DEBRIS_BODY_FLOATS * 4 // byte offset of the record
  const [ox, oy, oz] = debris.origin() // add it to a position from the records
  debris.setOrigin([2000, 0, -3000]) // whole metres, near your eye
  debris.setView([0, 1.7, 0], [0, 0, -1], Math.PI / 3, 200) // eye, facing, half cone, range
  console.log(first, ox + oy + oz, DEBRIS_AT.position, DEBRIS_STATE.paused)
}
```

### The records

- `records` is a storage buffer on the host's device. The step writes it each frame. It needs no read.
- Each body takes `DEBRIS_BODY_FLOATS` (44) floats, 176 bytes, at `slot * 176`.
- `DEBRIS_AT` names the first float of each field of a record: `position`, `maxSpin`, `rotation`,
  `linear`, `still`, `angular`, `state`, `half`, `shape`, `invInertia`, `gravityScale`, `matter`,
  `at`, `facing`, `previousPosition` and `previousRotation`. Read the exact numbers in
  `drivers/debris-gpu/debrisLayout.ts`.
- `DEBRIS_STATE` gives `empty` (0), `awake` (1), `asleep` (2) and `paused` (3). Both tables come
  from `trillion3d-physics/debris-gpu`.
- Bind `records` in your own render pass on the same device. The WGSL text of a record is
  `DEBRIS_BODY_WGSL`. Import it from `trillion3d-physics/debris-gpu`.
- A body that fell back to Jolt has no slot. Read its `pose`, which is exact.

### The previous pose

- `previousPosition` and `previousRotation` hold the pose the last step started from.
- Use them to draw between two steps: blend the previous pose and the pose by the part of the
  fixed step that has passed since the last one. The records then move smoothly at any frame rate.
- A body at rest, or paused, has its previous pose equal to its pose.
- `previousPosition` has the same origin as `position`.

### The origin

- The records hold positions relative to `gpuDebris.origin()`. A world position is the record
  position plus the origin. The origin is `[0, 0, 0]` at first.
- A 32-bit float holds a place to a tenth of a millimetre within a kilometre of the origin. It
  holds a place to four millimetres at 50 km. Move the origin near your eye as you travel.
- `gpuDebris.setOrigin(at)` moves the origin to `at`, in the world's whole metres. The GPU takes the
  move from each record in a submit of its own. No triangle of the static world is sent again.
- `setOrigin` throws a `RangeError` when `at` is not three whole numbers that 32 bits hold.
  It throws an `Error` while a recorded step is not submitted. Setting the same origin does nothing.
- `pose` and `state` stay in world coordinates. Only the records change.
- The facade starts the origin at `[0, 0, 0]`. It gives no option to change that.

### The view

- `gpuDebris.setView(eye, facing, halfCone, range)` tells the GPU where the world is seen from.
  `eye` is in world coordinates. `facing` is a direction: the driver makes it a unit vector.
  `halfCone` is in radians. `range` is in metres.
- A body whose box is farther than `range` from `eye`, or whose box is out of the cone of
  `halfCone` about `facing`, is paused. Its state is `paused` (3). It stays where it is, and keeps
  its speed. It goes on from there when it is seen again.
- This is the rule that the Jolt driver applies to decorative bodies
  (`drivers/jolt/world/report.cpp`).
- A `range` or a `halfCone` of 0 limits nothing. Before the first `setView`, every body is seen.
- A paused body costs the step one test. When no body in view moves, the driver records no step.
- `setView` throws a `RangeError` for an `eye` or a `facing` that is not three finite numbers, for a
  `facing` of zeros, and for a negative or non-finite `halfCone` or `range`.

## When the GPU is missing or lost

The router tries the GPU driver first for `debris`. It uses Jolt when the GPU driver cannot take
the body. The game is told once per reason through `onFallback`.

| Case | When it shows |
|---|---|
| No `gpu` option | at the first `add` of a debris body: `the host gave no GPU device` |
| The GPU driver fails to start | at the first `add` of a debris body: the error message is the reason |
| A debris shape other than box, sphere, capsule: a cylinder, a hull, a compound | at `add`, for that body only |
| A debris body with `continuous`, or with `contacts` | at `add`, for that body only: the GPU driver refuses it itself, because its step sweeps no body and tells no contact |
| The GPU driver is full | at `add`, for that body only |
| A static shape with no triangles: a hull of points that bound no volume, or a compound that holds one | the GPU driver stops; all debris go to Jolt |
| The device has no room for the static world (a buffer over what the device binds) | the GPU driver stops; all debris go to Jolt |
| The device is lost while it runs | at the next `step`; all debris go to Jolt |

```ts
const physics = await createPhysics({
  gpu: device,
  onFallback: ({ driver, reason, moved, dropped }) => {
    console.warn(`${driver} left: ${reason}`, moved.length, 'moved', dropped.length, 'dropped')
  },
})
```

- The GPU driver refuses `contacts` and `continuous` itself, in `serves`. It ignores a static body
  that debris pass through (a sensor, or a channel that stops no moving body).
- The GPU driver keeps the `gravity` array you gave it. To change the gravity, write the array, then
  move the view with `setView`.
- `moved` lists the ids that went on in Jolt, from their last known state. A body that was flying
  restarts from the last state the package read back, up to a quarter of a second old.
- `dropped` lists the ids no other driver could take. Those bodies are gone.
- A lost device is final. A stop caused by a static shape ends when you remove that static body. New debris then go to the GPU again.

## Errors

| Error | Cause |
|---|---|
| `UnservedRoleError` | no driver serves the body. It has `role` and `drivers` (each driver with its reason). |
| `RangeError` | a bad field, an unknown id, a static or kinematic debris, a debris with a `sensor` or a `filter`, a mesh with no area, a hull of points on one line or at one point, a kinematic body with a speed, a bad channel, a bad joint or query, an unknown role, a bad step, a bad origin or view of `gpuDebris` |
| `Error` | `impulse`, `setVelocity` or `teleport` on a `debris` body |
| `Error` | `impulse` or `setVelocity` on a static or kinematic body, or `moveTo` on a body that is not kinematic |
| `Error` | `step` without an encoder, `step` with another `seconds`, or `setOrigin` with a new origin, while a recorded step is not submitted |
| `Error` | the Jolt module was built from another word layout than the package |
| `Error` | `Jolt: <code> in a command.` after a raw command the module refuses |

`onWarning` reports, once per message: a budget that Jolt ran out of, a body Jolt lost at a place
that is no finite number, and a shape Jolt refused in a step. A step tells at most 4,096 contacts.
`onWarning` reports the contacts it lost.

## Raw commands

`physics.jolt` is the Jolt driver. Use it for roles that have no facade yet.
See [roles.md](roles.md#the-raw-command-route).

### Triangles of a cooked shape

`physics.jolt.module.shapeTriangles(handle)` gives the triangles of a cooked shape. `handle` is the
number you gave the raw command `OP.restore`. A driver that meets a shape outside Jolt reads them.

```ts
const triangles: Float32Array = physics.jolt.module.shapeTriangles(7)
console.log(triangles.length / 9, 'triangles')
```

- Each triangle takes nine floats: three corners, in metres, in the frame of the shape.
- The answer is empty for a handle that was never restored, or that `OP.release` freed.
- The module needs the C exports `jolt_shape_triangles`, `jolt_shape_triangle_buffer` and
  `jolt_shape_triangles_release`.

### A static tree built in a worker

`world.add` of a static body builds its tree on the calling thread. A large mesh then delays a frame.
`physics.gpuDebris` has no `addStaticTree`. The method is for a host that drives a debris driver
itself, made with `createDebrisDriver`. That host builds the tree in a worker.

```ts
// In the worker. This entry holds no WebGPU code.
import { staticTree } from 'trillion3d-physics/debris-gpu/worker'

const tree = staticTree({ triangles, position, rotation, friction, restitution })
if (tree) postMessage(tree, [tree.nodes, tree.triangles.buffer])
```

```ts
// On the thread that holds the GPU device.
driver.addStaticTree(id, tree)
```

- `triangles` is `{ positions, indices }`, in the frame of the body. `position` and `rotation` (a unit
  quaternion) place the body in the world. Apply a scale to `positions` first.
- A tree holds one placed body. Build another tree for each copy, and when the body moves.
- `staticTree` gives nothing for a body whose triangles all have no area. Then add nothing.
- The driver keeps the buffers of the tree. `removeStatic(id)` takes the body out.
- `addStaticTree` with an id already taken replaces the old tree.
- `addStaticTree` throws a `RangeError` for buffers that hold no whole node or triangle, such as
  buffers you already transferred.

## Free the world

`physics.dispose()` frees the drivers and the GPU resources the library made. It never closes
the device you gave. The Jolt module's memory goes with its last reference.
