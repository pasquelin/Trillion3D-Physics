# Roles

A role says what a body is for. The router uses the role to pick a driver. The table of roles is
`core/roles.json`. A body without a role is a `prop`.

## Summary

| Role | Drivers, preferred first | Meets | Web facade today |
|---|---|---|---|
| `prop` | `jolt` | all bodies | Yes |
| `debris` | `debris-gpu`, `jolt` | static bodies only | Yes |
| `character`, `ragdoll`, `vehicle`, `wall`, `cloth`, `hair`, `crowd` | `jolt` | all bodies | No: refused |

- **Meets** is the `meets` field of `roles.json`. `all` means the body collides with every body.
  `static` means it collides with the static bodies only.
- **Web facade** means `createPhysics` in the `trillion3d-physics` package ([web.md](web.md)).
- The Jolt driver of the web package serves only `prop` and `debris`
  (`SERVED` in `web/src/jolt/joltDriver.ts`).

A body of a role no driver can serve is refused with an `UnservedRoleError`. The message names the
role, and each driver with its reason.

## prop

**Use it for** ordinary rigid bodies: crates, balls, floors, walls, terrain.

- **Driver:** `jolt`. There is no fallback.
- **Shapes:** `box`, `sphere`, `capsule` (dynamic or static); `mesh` and `heightField` (static only).
- **Motion:** `static` or `dynamic`. The default is `dynamic`.
- **Acts after adding:** `setVelocity`, `impulse` (at the centre of mass, or at a world point),
  `teleport`, `remove`.
- **Pose:** always exact.
- **Refuses:**
  - a dynamic `mesh` or `heightField`: `a "mesh" is static, never dynamic`;
  - a mesh of no area, at `add`: `Jolt refused the mesh: it has no triangle of any area`;
  - a body when all the places are taken (16,384 by default, `bodies` option).

## debris

**Use it for** many small bodies that fly and come to rest: broken pieces, rubble, sparks with mass.

- **Drivers:** `debris-gpu`, then `jolt` when the GPU driver cannot take the body.
- **Meets** the static world only. Debris meet neither each other nor the other dynamic bodies. This
  holds on both drivers.
- **Shapes on the GPU:** `box`, `sphere`, `capsule`.
- **Static shapes the GPU can meet:** `box`, `mesh`, `heightField`. A static `sphere` or `capsule`
  has no exact triangles. When one exists, the GPU driver stops and all debris go to Jolt.
- **Pose on the GPU:** while the body flies, `pose` gives its start place, with `exact: false`.
  At rest it gives the exact place, with `exact: true`. The GPU driver reads its records back every
  15 steps, so a body is told at rest up to a quarter of a second late.
- **Draw in flight** from `physics.gpuDebris.records`, a GPU buffer on the host's device
  ([web.md](web.md#draw-debris-in-flight)).
- **Refuses:**
  - `motion: 'static'`: a `RangeError`, at `add`;
  - `setVelocity`, `impulse` and `teleport`: an `Error` that says the body moves by itself once
    added. This is by design. It holds on both drivers, so a game written without a GPU behaves
    the same with one.
- **Fallback:** [web.md](web.md#when-the-gpu-is-missing-or-lost) lists the cases and the report.
- **Capacity:** 16,384 debris by default on the GPU (`debris` option), 144 bytes each, twice.

## character, ragdoll, vehicle, wall, cloth, hair, crowd

**Use them for** their name. Each runs on `jolt`, and the C++ side has code for several of them
(`drivers/jolt/character/`, `ragdoll/`, `vehicle/`, `soft/`).

- **Web facade:** none yet. `physics.add({ role: 'cloth', ... })` throws an `UnservedRoleError`. The
  message says `the web package has no page for the role "cloth" yet, only raw command words`.
- **Code behind the roles:** the C++ folders are `drivers/jolt/character/`, `ragdoll/`, `vehicle/`
  and `soft/` (cloths, ropes, volumes). No folder carries the name `wall`, `hair` or `crowd`. Read
  the code before you rely on one of them.

## The raw command route

The Jolt driver exposes its command words. A game can write the commands of any role by hand.

```ts
import { createPhysics } from 'trillion3d-physics'
import { OP } from 'trillion3d-physics/jolt'

const physics = await createPhysics()
physics.jolt.commands.put([OP.gravity], [0, -1.6, 0]) // words first, then floats
physics.step()
```

- `physics.jolt.commands.put(words, floats, bytes)` queues one command for the next step.
- `OP` holds the opcodes. `web/src/jolt/layout.ts` holds the numbers. `drivers/jolt/world/layout.h`
  says what each command carries.
- `physics.jolt.engineIdOf(id)` gives the engine id that raw words use to name a body added by the
  facade. The slot is `engineId & BODY_INDEX`.
- `physics.jolt.module.exports` gives the whole C API of the module, and `module.memory` its memory.
- A raw body, written with `put`, is unknown to the facade. `pose` and `remove` do not see it.
- The module refuses a command it does not know, or a module command of a build without the
  module. `step` then throws an error such as `Jolt: BAD_COMMAND in a command.`

This route is for hosts that need a role before the facade has a page for it. The layout may
change. `LAYOUT_DIGEST` in `web/src/jolt/layout.ts` makes the package refuse a module built from
another layout.
