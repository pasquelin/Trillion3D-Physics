# Roles

A role says what a body is for. The router uses the role to pick a driver. The table of roles is
`core/roles.json`. A body without a role is a `prop`.

## Summary

| Role | Drivers, preferred first | Meets | Web facade today | Rust crate today |
|---|---|---|---|---|
| `prop` | `jolt` | all bodies | Yes | Yes |
| `debris` | `debris-gpu`, `jolt` | static bodies only | Yes, with a host GPU device | Yes, on Jolt. A host GPU driver goes first. |
| `character`, `ragdoll`, `vehicle`, `wall`, `cloth`, `hair`, `crowd` | `jolt` | all bodies | No: refused | No: refused |

- **Meets** is the `meets` field of `roles.json`. `all` means the body collides with every body.
  `static` means it collides with the static bodies only.
- **Web facade** means `createPhysics` in the `trillion3d-physics` package ([web.md](web.md)).
- **Rust crate** means `Physics` in the crate `trillion3d-physics` ([rust.md](rust.md)).
- The Jolt driver of the web package serves only `prop` and `debris`
  (`SERVED` in `web/src/jolt/joltDriver.ts`).
- The Jolt driver of the Rust crate serves only `prop` and `debris` (`Jolt::serves` in
  `rust/src/jolt/driver.rs`).

A body of a role no driver can serve is refused with an `UnservedRoleError`. The message names the
role, and each driver with its reason.

## prop

**Use it for** ordinary rigid bodies: crates, balls, floors, walls, terrain.

- **Driver:** `jolt`. There is no fallback.
- **Shapes:** `box`, `sphere`, `capsule`, `cylinder`, `hull` and `compound` (static, kinematic or
  dynamic); `mesh` (static or kinematic); `heightField` (static only).
- **Motion:** `static`, `kinematic` or `dynamic`. The default is `dynamic`.
- **Acts after adding:** `setVelocity` and `impulse` (dynamic bodies; `impulse` at the centre of mass,
  or at a world point), `moveTo` (kinematic bodies), `teleport`, `remove`.
- **Also on the web:** contacts and sensors, collision filters, queries (`castRay`, `castShape`,
  `overlap`) and joints (`fixed`, `point`, `hinge`, `slider`). [web.md](web.md) has an example of each.
- **Pose:** always exact.
- **Refuses:**
  - a dynamic `mesh`: `a "mesh" is never dynamic`;
  - a `heightField` that is not static: `a "heightField" is static alone`;
  - a mesh of no area, at `add`: `Jolt refused the mesh: it has no triangle of any area`;
  - a hull of points on one line or at one point, at `add`: `Jolt refused the hull: it has no volume`;
  - `setVelocity` and `impulse` on a static or a kinematic body: `a static body takes no speed`;
  - a body when all the places are taken (16,384 by default, `bodies` option).
- **In Rust:**
  - The shapes are `Box`, `Sphere`, `Capsule`, `Cylinder`, `Hull` and `Compound` (static, kinematic
    or dynamic), `Mesh` (static or kinematic) and `HeightField` (static only).
  - The motions are `Static`, `Kinematic` and `Dynamic`. `Dynamic` is the default.
  - The acts are `set_velocity` and `impulse` (dynamic bodies), `move_to` (kinematic bodies),
    `teleport` and `remove`.
  - Contacts and sensors, filters, queries (`cast_ray`, `cast_shape`, `overlap`) and joints
    (`Fixed`, `Point`, `Hinge`, `Slider`) work as on the web. [rust.md](rust.md) has an example of each.
  - A dynamic mesh gives `Error::UnservedRole`. The reason is `a mesh is never dynamic`.
  - A height field that is not static gives `Error::UnservedRole`. The reason is
    `a height field is static alone`.
  - A mesh of no area, or a hull of points on one line or at one point, gives `Error::Driver` at `add`.
  - A full Jolt gives `Error::UnservedRole` (16,384 places by default, `Budget::bodies`).
  - `set_velocity` and `impulse` on a static or a kinematic body give `Error::Refused`:
    `a static body takes no speed`. `teleport` works on a static body in Rust.

## debris

**Use it for** many small bodies that fly and come to rest: broken pieces, rubble, sparks with mass.

- **Drivers:** `debris-gpu`, then `jolt` when the GPU driver cannot take the body.
- **Meets** the static world only. Debris meet neither each other nor the other dynamic bodies. This
  holds on both drivers.
- **Shapes on the GPU:** `box`, `sphere`, `capsule`.
- **Static shapes the GPU can meet:** `box`, `sphere`, `capsule`, `cylinder`, `hull`, `compound`,
  `mesh`, `heightField`. A round shape is met by triangles within a stated error
  ([architecture.md](architecture.md#the-static-world-on-the-gpu)). A shape with no triangles (a hull
  that bounds no volume) stops the GPU driver, and all debris go to Jolt.
- **Refused by the GPU driver, sent to Jolt:** a debris body with `continuous` or `contacts`.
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
- **Capacity:** 16,384 debris by default on the GPU (`debris` option), 176 bytes each, twice.
- **In Rust:**
  - The crate has no GPU driver. Debris run on Jolt, as decorative bodies, until the host gives its
    own driver in `Config::drivers` under the name `debris::DRIVER` ([rust.md](rust.md#gpu-debris-the-crate-ships-the-data-the-host-writes-the-driver)).
  - The first debris body then gives a `Notice::Fallback` for `debris-gpu`.
    The reason is `this host has no such driver`.
  - Shapes on Jolt: `Box`, `Sphere`, `Capsule`, `Cylinder`, `Hull` and `Compound`. A debris body is
    dynamic, so a mesh and a height field are refused.
  - Jolt sweeps every debris body, whatever its `continuous` says. A fast debris body does not pass
    through a floor of triangles.
  - `motion: Motion::Static` or `Motion::Kinematic` gives `Error::InvalidBody`, at `add`. So do
    `sensor` and `filter`.
  - `set_velocity`, `impulse`, `move_to` and `teleport` give `Error::Refused`:
    `a debris body moves by itself once added`. This holds with and without a host driver.
  - Poses from Jolt are always exact. A host driver gives its own `exact`.

## character, ragdoll, vehicle, wall, cloth, hair, crowd

**Use them for** their name. Each runs on `jolt`, and the C++ side has code for several of them
(`drivers/jolt/character/`, `ragdoll/`, `vehicle/`, `soft/`).

- **Web facade:** none yet. `physics.add({ role: 'cloth', ... })` throws an `UnservedRoleError`. The
  message says `the web package has no page for the role "cloth" yet, only raw command words`.
- **Rust crate:** `physics.add(Body { role: Role::Cloth, .. })` gives `Error::UnservedRole`. The
  reason of `jolt` is `this crate has no page for the role "cloth" yet, only raw command words`.
  Raw command words go through `physics.driver_mut::<Jolt>()` ([rust.md](rust.md#raw-command-words)).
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

In Rust, the same route is `Jolt::write` (an `unsafe` function), `Jolt::engine_id` and
`Jolt::raw_poses`. The words come from `trillion3d_physics::jolt::layout`
([rust.md](rust.md#raw-command-words)). The ragdoll commands need the feature `ragdoll`, which is on
by default.

This route is for hosts that need a role before the facade has a page for it. The layout may
change. `LAYOUT_DIGEST` in `web/src/jolt/layout.ts` makes the package refuse a module built from
another layout.
