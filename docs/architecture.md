# Architecture

An object names a **role**. The **router** picks a **driver** for it. A driver runs one engine.

```
core/                 what every driver and every language shares
  roles.json          the one table of roles: drivers by preference, and what each role meets
  printRoles.ts       prints roles.h, roles.rs and web/src/roles.ts from it
drivers/
  jolt/               Jolt Physics behind the flat C API
    modules.h         the one file that names a module
    world/            bodies, shapes, commands, contacts, queries, poses
    character/ joints/ vehicle/ soft/ water/ terrain/
    ragdoll/          a module: a build can leave it out
  debris-gpu/         debris stepped on the GPU: WGSL, its record layout, its static world
web/                  the npm package (TypeScript): the router, the world, the facade
rust/                 the Rust crate: the router, the world, the Jolt driver (Cargo.toml is at the root)
cook/  bench/  docs/
JoltPhysics/          the pinned upstream, never edited
```

## Roles

| Role | Drivers, by preference |
|---|---|
| `prop`, `character`, `ragdoll`, `vehicle`, `wall`, `cloth`, `hair`, `crowd` | `jolt` |
| `debris` | `debris-gpu`, `jolt` |

- `core/roles.json` is the only place a role is written. A script prints it for each language
  (`roles.h`, `roles.ts`, `roles.rs`). A check fails when a printed file is stale.
- Each role has `drivers` (the preferred one first) and `meets`. `meets` is `all` (the body
  collides with every body) or `static` (it collides with the static bodies only).
- A body without a role is a `prop`.
- A body of a role that meets `static` cannot itself be static.
- A role no driver of the host can serve is refused with an `UnservedRoleError`. It names the role,
  each driver and its reason.

[roles.md](roles.md) says what each role supports today.

## The router

A pure function: `route(role, host) -> driver`. `host` lists the drivers that are ready. The first
preferred driver that is ready wins. It runs once per added body, never per step.

A driver is ready for a body when `stopped()` answers nothing and `serves(body)` answers `true`.
A driver that is not ready gives a reason. The game is told once per reason, through `onFallback`.

A driver that fails while it runs (a lost GPU device) leaves the host. At the next step, its bodies
are read with `state(id)` and added again to the next driver of their role. A body no driver takes
is dropped. The page is told once, with the moved and the dropped ids.

## The driver contract

| Call | Needed | What it does |
|---|---|---|
| `name` | yes | its identity |
| `serves(body)` | yes | answers `true`, or the reason it refuses this body now (a shape it lacks, a full budget) |
| `add(id, body)`, `remove(id)` | yes | a body enters or leaves |
| `step(seconds, encoder?)` | yes | one fixed step. A driver on a GPU records it in `encoder`, where the host gives one, and submits nothing. Any other driver leaves `encoder` alone. |
| `submitted()` | no | told once the host submitted the encoder it gave `step`. A driver on a GPU maps its read-back only then. |
| `pose(id)` | yes | the place and turn it can give now, and whether they are exact |
| `state(id)` | yes | the last state known: place, turn, speeds, sleep. Another driver goes on from it. |
| `dispose()` | yes | forgets its bodies and frees what it made; in native code the Jolt world stays until the program ends |
| `stopped()` | no | the reason it can hold its bodies no more; nothing while it can |
| `addStatic(id, body)`, `removeStatic(id)` | no | the static bodies, told to a driver that does not simulate them and whose own bodies meet them |
| `setVelocity`, `impulse`, `teleport` | no | what a game does to a body. A driver without the call cannot do it. |

- The host that gives an encoder to `step` submits it, then calls `submitted()`. The world calls
  `submitted()` on each driver that has it.
- A driver imports the core, never another driver. The router is the only code that knows several.
- What a driver cannot do it refuses at `add`, through `serves`. It never does it wrongly in silence.
- The world refuses `setVelocity`, `impulse` and `teleport` on a body of a role that meets `static`,
  on every driver. The same game then runs with a GPU and without one.
- A driver added later (a neural cloth, a capsule crowd) is one folder, one name in `roles.json`, and one line in `createPhysics`.
  [extending.md](extending.md) gives the steps.

## Debris

Debris meet the static world. They meet neither each other nor the game's bodies, on both drivers.
`pose` gives the exact place once a body rests, and the start place while it flies, marked not exact.
The host lends its GPU device. The library never opens one.

### The static world on the GPU

The GPU driver meets static bodies by triangles. A static body that debris do not stop on (a sensor,
or a body of another channel) is never sent to it.

| Static shape | Triangles |
|---|---|
| `box`, `mesh`, `heightField` | exact |
| `hull` | the faces of its convex hull, exact |
| `sphere`, `capsule`, `cylinder` | a mesh within `roundError(radius)` of the true surface |
| `compound` | the triangles of each part, placed in the body's frame |

- `roundError(radius)` is `min(max(0.005, radius / 1000), radius / 20)`, in metres.
- The triangles stand at most that far off the true surface, in or out. For a radius of 1 m, that is 5 mm.
- The 5 mm floor is the depth a body may sink in a contact. The bound is never over a twentieth of the
  radius, and never under a thousandth of it.
- The bound covers the triangles. This repository does not state a bound on the contact result.
- A static shape with no triangles stops the driver: a hull of points that bound no volume, or a
  compound that holds one. All debris then go to Jolt. The driver starts again when you remove that body.
- A device with no room for the static world also stops the driver (`stopped()` gives the reason).

The static world is a tree of two levels. Each node holds a box:

- **The body's tree:** one for each static body, over its triangles. It counts its nodes and its
  triangles from its own first, so it is written once, wherever it lies in the buffers.
  `addStatic` builds it. `addStaticTree` takes one built before, in a worker for example
  ([web.md](web.md#a-static-tree-built-in-a-worker)).
- **The world's tree:** one small tree over the static bodies.
- A static body added or removed rewrites that body's tree and the small tree. No other body is sent again.
- A tree is at most 31 edges deep. A walk holds 64 nodes at most: 32 of the world's tree, 32 of a body's.

### The pause

`setView` on the GPU driver gives an eye, a cone and a range. A debris body out of that view is
paused: its state is `paused`, it keeps its place and its speed, and it costs the step one test. The
rule is the one of the Jolt driver for decorative bodies. When no body in view moves, the driver
records no step. [web.md](web.md#the-view) gives the call.

### The records

Each record holds the pose and the previous pose, for a host to draw between steps. Places in the
records are relative to an origin that the host moves with `setOrigin`, so 32 bits stay precise
far from the world's origin ([web.md](web.md#draw-debris-in-flight)).

Excluded for patent reasons: augmented vertex block descent (AVBD), mass split by contact count, one
rigid pipeline shared between CPU and GPU.

## Modules of the Jolt driver

A module plugs into named points. The world, the joints and the water call these points and name no
module. `drivers/jolt/modules.h` declares them. Each point is an inline function that calls the
module when the build has it (`if constexpr`). A module left out costs nothing.

`-DRAGDOLL=OFF` builds without the ragdoll. Its commands are then refused as `BAD_COMMAND`. A build
with every module computes exactly what it computed before. The ragdoll is the only module today.

The points come in six families:

| Family | Points | What they do |
|---|---|---|
| Commands | `isModuleCommand`, `moduleCommand` | tell whether an opcode is a module's, and run it |
| The step | `beforeStep`, `afterStep`, `writeModules` | drive the module before the bodies move, close joints after, write its state |
| Body life | `dropPart`, `bodyLeaves`, `supportGone`, `heldBodyMoved`, `frictionSet`, `partPaused` | tell the module when a part or a body is removed, loses its support, is moved or changes friction, and whether a part sleeps |
| Joints | `partJointed` | tell the module that the page joined or unjoined a body and a part |
| Contacts | `partsHold`, `partHolds`, `partAnswers`, `partStruckMass`, `partPushed`, `partStruck` | filter contacts and pass blows to a part. The first four are read during the step, from any thread. |
| Water | `partReadsWater`, `partInWater`, `partDensity` | tell a part how much water reaches it, and the density the water bears it at |

In `modules.h`, the joint point sits under the heading of the body-life points. [extending.md](extending.md)
says how to add a module.
