<div align="center">

# Trillion3D Physics

### One physics library for games. Each body names its role. The library picks the engine. MIT, for the web and for Rust.

[![CI](https://github.com/pasquelin/Trillion3D-Physics/actions/workflows/ci.yml/badge.svg)](https://github.com/pasquelin/Trillion3D-Physics/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/trillion3d-physics?color=2b2d30&logo=npm&logoColor=cb3837)](https://www.npmjs.com/package/trillion3d-physics)
[![crates.io](https://img.shields.io/crates/v/trillion3d-physics?color=2b2d30&logo=rust&logoColor=e43716)](https://crates.io/crates/trillion3d-physics)
[![docs.rs](https://img.shields.io/docsrs/trillion3d-physics?color=2b2d30&logo=docsdotrs&logoColor=white)](https://docs.rs/trillion3d-physics)
[![License](https://img.shields.io/badge/license-MIT-2b2d30)](#licence)
[![C++17](https://img.shields.io/badge/C%2B%2B-17-2b2d30?logo=cplusplus&logoColor=659ad2)](#building)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-SIMD-2b2d30?logo=webassembly&logoColor=654ff0)](#the-web-module)

**[Site](https://www.trillion3d.com)** · **[npm](https://www.npmjs.com/package/trillion3d-physics)** · **[crates.io](https://crates.io/crates/trillion3d-physics)** · **[Engine](https://github.com/pasquelin/Trillion3D)** · **[Issues](https://github.com/pasquelin/Trillion3D-Physics/issues)**

</div>

---

Trillion3D Physics runs rigid bodies behind one small interface. Any game engine can use it. It
does not need the Trillion3D engine. It does not need one GPU maker.

A game adds a body and gives it a **role**: `prop`, `debris` and so on. The **router** reads the
role and picks a **driver**. A driver is the code that runs one physics engine. The game never
names a driver.

## Where to start

| You want to… | Read |
|---|---|
| Use the library in a web page | [Install](#install), then [Start on the web](#start-on-the-web) |
| Use the library in Rust | [Install](#install), then [Start in Rust](#start-in-rust) |
| Know what each role does | [docs/roles.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/roles.md) |
| Add a role, a driver or a module | [docs/extending.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/extending.md) |
| Change the library | [Building](#building) and [CONTRIBUTING.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/CONTRIBUTING.md) |

## What it brings

- **One interface, many engines.** [Jolt Physics](https://github.com/jrouwe/JoltPhysics) serves
  every role. A second driver runs debris on the GPU. A new driver is one folder, one name in
  `core/roles.json`, and one line in `createPhysics` ([docs/extending.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/extending.md)).
- **A fallback that keeps the game running.** Without a GPU device, or after the device is lost,
  debris go on in Jolt. The game gets one report with the reason.
- **One batched call per step.** Jolt sits behind a flat C API. One `jolt_step` call reads a buffer
  of command words and writes a buffer of poses. The cost of the call does not grow with the
  number of bodies.
- **Modules you can leave out.** `-DRAGDOLL=OFF` builds Jolt without the ragdoll. The Rust crate
  has the feature `ragdoll`, on by default.
- **Jolt stays unmodified.** `JoltPhysics/` is the pinned upstream. This repository adds code
  beside it.

## Install

| Target | Command | Needs |
|---|---|---|
| Web | `npm install trillion3d-physics` | Node 22.18 or newer, or a browser with WebAssembly. |
| Rust | `cargo add trillion3d-physics` | Rust 1.86 or newer, CMake 3.20 or newer, a C++17 compiler. |

Then read [Start on the web](#start-on-the-web) or [Start in Rust](#start-in-rust).

## Roles

| Role | Driver (fallback) | Why | What the web package offers today | What the Rust crate offers today |
|---|---|---|---|---|
| `prop` | `jolt` | Rigid bodies of any size, static or dynamic. | Yes: box, sphere, capsule, cylinder, hull, compound, mesh (never dynamic), static height field. Also kinematic bodies, contacts, collision filters, queries and joints. | Yes: box, sphere, capsule, cylinder, hull, compound, mesh (never dynamic), static height field. Also kinematic bodies, contacts, collision filters, queries and joints. |
| `debris` | `debris-gpu` (`jolt`) | Thousands of small bodies that meet only the static world, stepped on the GPU. | Yes: box, sphere, capsule. Needs a host GPU device for the GPU driver. | Yes: box, sphere, capsule, cylinder, hull, compound, on Jolt, which sweeps every debris body. The crate has no GPU driver: the host writes it. |
| `character`, `ragdoll`, `vehicle`, `wall`, `cloth`, `hair`, `crowd` | `jolt` | Jolt has the code for them. | No. The facade refuses them. Raw command words reach them ([docs/roles.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/roles.md)). | No. Same as the web. |

The file `core/roles.json` holds the table of roles. A script prints it for TypeScript, C++
and Rust.

## Drivers

A driver runs the bodies of the roles it serves. The router tries the drivers of a role in order.

| Driver | Where | What it runs |
|---|---|---|
| `jolt` | `drivers/jolt/` | Jolt Physics. It serves every role. It is the fallback. |
| `debris-gpu` | `drivers/debris-gpu/` | Debris stepped on the host's WebGPU device. Web only. |

## Measured numbers

These numbers cover the `debris` role only, on one GPU. Other GPU makers are not measured.

- **Machine and method:** Apple M2 Max, three runs on a quiet machine.
- **Where:** the web engine's worktree, before the code moved to this repository.
- **Source:** [issue 1687 of the engine, comment 7873243413](https://github.com/pasquelin/Trillion3D/issues/1687#issuecomment-7873243413).

| Debris | Jolt, 4 threads | GPU | GPU faster by |
|---|---|---|---|
| 1,000 | 0.48 to 0.58 ms a step | 0.09 to 0.14 ms a step | 4.2 to 6.3 times |
| 10,000 | 4.12 to 5.04 ms a step | 0.13 to 0.29 ms a step | 17.5 to 33.7 times |
| 50,000 | 20.9 to 25.5 ms a step | 0.26 to 0.36 ms a step | 69.9 to 95.3 times |

At 10,000 debris, the GPU 95th percentile is at most 0.38 ms. The worst single step is 4.4 ms. All
bodies came to rest. None ended under the floor.

These debris meet the static world only, on both drivers. They do not meet each other.

The measures came before the changes of issue 2. These changes are the previous pose in each
record, the two-level tree, the triangles of round shapes, the origin and the pause. The current
version is not measured yet.

The GPU proof (`npm run test:gpu`) passes from this repository on the same machine, in Node. No
browser has loaded the npm package alone yet.

## Start on the web

The package `trillion3d-physics` is in `web/`. Install it with `npm install trillion3d-physics`.
It needs Node 22.18 or newer.

To change the library, build the package from a clone:

1. Build the Jolt module with emscripten ([The web module](#the-web-module)).
2. Build the package:

```sh
cd web
npm install
npm run build        # writes web/build/, with joltPhysics.wasm inside
```

The build reads `build/joltPhysics/joltPhysics.wasm` at the repository root. To use another file,
run `npm run build -- --wasm <path>`.

To use the package, add a body, step the world and read its pose:

```ts
import { createPhysics } from 'trillion3d-physics'

const physics = await createPhysics()
physics.add({ motion: 'static', shape: { type: 'box', halfExtents: [20, 1, 20] }, position: [0, -1, 0] })
const ball = physics.add({ shape: { type: 'sphere', radius: 0.3 }, position: [0, 3, 0] })

for (let k = 0; k < 180; k++) physics.step() // one step is 1/60 s
console.log(physics.pose(ball)) // { position, rotation, exact }
```

The web facade handles `prop` and `debris` today. Jolt runs on the calling thread. For the
kinematic bodies, contacts, filters, queries, joints, GPU debris, fallback and errors, read
[docs/web.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/web.md).

## Start in Rust

The crate `trillion3d-physics` is at the root of this repository. Its Rust code is in `rust/`.
Install it from crates.io with `cargo add trillion3d-physics`. Or write
`trillion3d-physics = "0.1"` in `[dependencies]`. It needs Rust 1.86 or newer, CMake 3.20 or newer
and a C++17 compiler. On x86-64, the CPU needs AVX2.

To change the library, clone it with its Jolt submodule. Then use the clone by path:

```toml
[dependencies]
trillion3d-physics = { path = "../Trillion3D-Physics" }
```

To use the crate, add a body, step the world and read its pose:

```rust
use trillion3d_physics::{Body, Config, Motion, Physics, STEP, Shape};

fn main() -> Result<(), trillion3d_physics::Error> {
    let mut physics = Physics::new(Config::default())?;
    physics.add(Body {
        shape: Shape::Box { half_extents: [10.0, 0.5, 10.0] },
        motion: Motion::Static,
        position: [0.0, -0.5, 0.0],
        ..Body::default()
    })?;
    let ball = physics.add(Body {
        shape: Shape::Sphere { radius: 0.3 },
        position: [0.0, 3.0, 0.0],
        ..Body::default()
    })?;
    for _ in 0..180 {
        physics.step(STEP)?; // one step is 1/60 s
    }
    println!("{:?}", physics.pose(ball)); // Some(Pose { position, rotation, exact })
    Ok(())
}
```

The Rust facade handles `prop` and `debris` today. A program holds one world. The crate has no GPU
driver: the host writes it. For the requirements, errors and raw command words, read [docs/rust.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/rust.md).

## Documentation

| File | Content |
|---|---|
| [docs/architecture.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/architecture.md) | Roles, router, driver contract, Jolt modules. |
| [docs/roles.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/roles.md) | One section per role: driver, support, limits. |
| [docs/web.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/web.md) | The web package, step by step. |
| [docs/rust.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/rust.md) | The Rust crate, step by step. |
| [docs/extending.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/docs/extending.md) | Add a role, a driver or a Jolt module. |
| [CONTRIBUTING.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/CONTRIBUTING.md) | Rules for a change. |

## What Jolt gets from this repository

Under `drivers/jolt/` the library adds, on top of Jolt:

- **A batched command and pose protocol** (`drivers/jolt/world/`): bodies, shapes, impulses,
  velocities, teleports and kinematic moves written as words. Poses go out once per step a body
  moves, and once as it sleeps. A body beyond the view's range is frozen. A decorative body is
  simulated only in view.
- **Collision filters** (`drivers/jolt/world/filters.h`): channels, and what each body stops and senses.
- **Contacts, casts and overlaps** (`drivers/jolt/world/contacts.cpp`, `overlap.cpp`): enter and
  leave events keyed by the engine's ids.
- **A character** (`drivers/jolt/character/`): an upright capsule that slides, climbs stairs and pushes bodies.
- **Buoyancy** (`drivers/jolt/water/`): one submerged-volume integrator for every shape Jolt builds.
- **Joints, vehicles and terrains** (`drivers/jolt/joints/`, `vehicle/`, `terrain/`).
- **Soft bodies and ragdolls** (`drivers/jolt/soft/`, `ragdoll/`).
- **Cooked shapes** (`cook/cook.cpp`, `drivers/jolt/world/blob.h`, `restore.cpp`): the engine's compiler
  cooks meshes, hulls and soft bodies into Jolt's own binary state.
- **A hand-over between modules** (`drivers/jolt/world/carry.cpp`): the state of every body and
  vehicle, saved and restored with Jolt's `SaveState` and `RestoreState`.

The word layouts come from the engine (`packages/sdk-core/src/physics/layout.ts`).
`drivers/jolt/world/layout.h`, `drivers/jolt/world/hypot.h` and `drivers/jolt/water/waveModel.h` are
printed from it and are never edited here.

## Building

A build needs CMake 3.20 or newer, a C++17 compiler and the Jolt submodule:

```sh
git clone --recurse-submodules https://github.com/pasquelin/Trillion3D-Physics.git
# or, in a clone without it:
git submodule update --init
```

### The web module

This build needs [emscripten](https://emscripten.org) and Ninja. It is the build that the engine
runs (`scripts/build/build-physics-wasm.ts`). It writes `joltPhysics.wasm`. With `-DTHREADS=ON`, it
also writes `joltPhysicsThreads.wasm`. That module uses shared memory and Jolt's thread pool, for
cross-origin isolated pages.

```sh
emcmake cmake -G Ninja -S . -B build/joltPhysics -DCMAKE_BUILD_TYPE=Distribution -DTHREADS=OFF
cmake --build build/joltPhysics --target joltPhysics
emcmake cmake -G Ninja -S . -B build/joltPhysicsThreads -DCMAKE_BUILD_TYPE=Distribution -DTHREADS=ON
cmake --build build/joltPhysicsThreads --target joltPhysicsThreads
```

Each module is standalone. It uses SIMD and has no JavaScript glue. The engine's loader starts it
on an imported memory. The engine keeps the built modules in its own repository, next to that
loader. Emscripten 6.0.10, the version of the CI, builds them byte for byte.

### The native library

The system's compiler builds the same C API as the static library `trillion3dPhysics`. It builds
Jolt as the library `Jolt`:

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Distribution
cmake --build build/native --target trillion3dPhysics
```

A native application adds this repository as a subdirectory. Or it links the two archives:

```cmake
add_subdirectory(Trillion3D-Physics)
target_link_libraries(my_app PRIVATE trillion3dPhysics)
```

Then call the `extern "C"` functions (`jolt_init`, `jolt_buffer`, `jolt_step` and others) as the
web module exports them. The file `bench/native.cpp` is a complete caller. Jolt is built without
RTTI (run-time type information) or exceptions, as for the web.

### The compiler's cook

`-DCOOK=ON` builds `joltCook`. The engine's compiler links this native library to cook shapes
(`cook/cook.cpp`). It uses the same Jolt settings as the web module.

## Layout

| Path            | What                                                                       |
| --------------- | -------------------------------------------------------------------------- |
| `core/`         | the table of roles, and the files printed from it                          |
| `drivers/jolt/` | Jolt behind the C API: world, commands, shapes, filters, contacts, modules |
| `drivers/debris-gpu/` | debris stepped on the GPU: WGSL, record layout, static world         |
| `web/`          | the npm package `trillion3d-physics` (TypeScript)                          |
| `rust/`         | the Rust crate `trillion3d-physics`: its code, tests and example; its `Cargo.toml` is at the root |
| `cook/`         | the native cook the engine's compiler links                                |
| `bench/`        | the native bench, compared with the web module's; never shipped            |
| `JoltPhysics/`  | Jolt Physics, the pinned submodule                                         |
| `CMakeLists.txt` | the one build file: web module, native library, cook and bench            |

## Licence

MIT. See [LICENSE](https://github.com/pasquelin/Trillion3D-Physics/blob/main/LICENSE). Jolt Physics is MIT too, copyright 2021 Jorrit Rouwe. Its notice is in
[THIRD_PARTY_NOTICES.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/THIRD_PARTY_NOTICES.md) and must travel with every build of this
repository, web or native.

Contributing: [CONTRIBUTING.md](https://github.com/pasquelin/Trillion3D-Physics/blob/main/CONTRIBUTING.md).

Site: [www.trillion3d.com](https://www.trillion3d.com).
