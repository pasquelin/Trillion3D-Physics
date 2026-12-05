<div align="center">

# Trillion3D Physics

### The physics of the Trillion3D engine — Jolt Physics behind one flat, batched C API, built to WebAssembly for the web and as a static library for native applications.

[![License](https://img.shields.io/badge/license-MIT-2b2d30)](#licence)
[![C++17](https://img.shields.io/badge/C%2B%2B-17-2b2d30?logo=cplusplus&logoColor=659ad2)](#building)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-SIMD-2b2d30?logo=webassembly&logoColor=654ff0)](#the-web-module)

**[Site](https://www.trillion3d.com)** · **[Engine](https://github.com/pasquelin/Trillion3D)** · **[Issues](https://github.com/pasquelin/Trillion3D-Physics/issues)**

</div>

---

Trillion3D Physics is the simulation shared by the [Trillion3D engine](https://github.com/pasquelin/Trillion3D)
on the web and its native desktop engine: [Jolt Physics](https://github.com/jrouwe/JoltPhysics),
pinned as a submodule and never modified, under a C API of our own. One `jolt_step` call per fixed
step reads a buffer of command words and writes a buffer of poses and one of events; no
per-object wrapper crosses the boundary, so a page pays one call per step whatever the number of
bodies.

## What it adds to Jolt

- **A batched command and pose protocol** (`src/world.cpp`, `src/commands.cpp`, `src/report.cpp`):
  bodies, shapes, impulses, velocities, teleports and kinematic moves written as words; poses sent
  once per step a body moves, and once as it sleeps; bodies beyond the view's range frozen with
  their velocities kept, decorative ones simulated only in view.
- **Collision filters** (`src/filters.h`): channels, what each body stops and senses, one table read
  by Jolt's pair filters, the contact listener and the queries.
- **Contacts, casts and overlaps** (`src/contacts.cpp`, `src/overlap.cpp`): enter and leave events
  keyed by the engine's ids, a leave never lost when the buffer is full.
- **A character** (`src/character.cpp`): Jolt's `CharacterVirtual` as an upright capsule that slides,
  climbs stairs, stands on slopes, is carried and pushes bodies with a bounded strength.
- **Buoyancy** (`src/buoyancy.cpp`, `src/submerged.h`, `src/waterPlanes.cpp`): one exact
  submerged-volume integrator for every shape Jolt builds, water planes fitted per piece from the
  engine's wave model, mud that holds what sinks in it.
- **Joints, vehicles and terrains** (`src/joints.cpp`, `src/keptPath.cpp`, `src/vehicles.cpp`,
  `src/terrain.cpp`): Jolt's constraints and vehicle controllers set and tuned in place, a path
  joint whose bend does no work, height fields written by region.
- **Soft bodies and ragdolls** (`src/soft.cpp`, `src/ragdoll*.cpp`): cloths, ropes and volumes with
  bounded solvers; active ragdolls that balance, brace, fall, get up, grab and aim.
- **Cooked shapes** (`cook/cook.cpp`, `src/blob.h`, `src/restore.cpp`): the engine's compiler cooks
  meshes, hulls and soft bodies natively into Jolt's own binary state, and the simulation restores
  them without building a tree or a hull.
- **A hand-over between modules** (`src/carry.cpp`): the run-time state of every body and vehicle,
  saved and restored by Jolt's own `SaveState` and `RestoreState`.

The word layouts are the engine's (`packages/sdk-core/src/physics/layout.ts`); `src/layout.h`,
`src/hypot.h` and `src/waveModel.h` are printed from it by the engine and are never edited here.

## Building

Requirements: CMake 3.20 or newer, a C++17 compiler, and the Jolt submodule:

```sh
git clone --recurse-submodules https://github.com/pasquelin/Trillion3D-Physics.git
# or, in a clone without it:
git submodule update --init
```

### The web module

With [emscripten](https://emscripten.org) and Ninja, the build the engine runs
(`scripts/build/build-physics-wasm.ts`), which writes `joltPhysics.wasm` and, with `-DTHREADS=ON`,
`joltPhysicsThreads.wasm` (shared memory, Jolt's thread pool, for cross-origin isolated pages):

```sh
emcmake cmake -G Ninja -S . -B build/joltPhysics -DCMAKE_BUILD_TYPE=Distribution -DTHREADS=OFF
cmake --build build/joltPhysics --target joltPhysics
emcmake cmake -G Ninja -S . -B build/joltPhysicsThreads -DCMAKE_BUILD_TYPE=Distribution -DTHREADS=ON
cmake --build build/joltPhysicsThreads --target joltPhysicsThreads
```

Each is one standalone module with SIMD and no JavaScript glue: the engine's loader instantiates it
on an imported memory. The engine keeps the built modules in its own repository, next to that
loader; emscripten 6.0.10, the CI's, builds them byte for byte.

### The native library

With the system's compiler, the same C API as the static library `trillion3dPhysics`, and Jolt's
as `Jolt`:

```sh
cmake -S . -B build/native -DCMAKE_BUILD_TYPE=Distribution
cmake --build build/native --target trillion3dPhysics
```

A native application adds this repository as a subdirectory, or links the two archives:

```cmake
add_subdirectory(Trillion3D-Physics)
target_link_libraries(my_app PRIVATE trillion3dPhysics)
```

and calls the `extern "C"` functions (`jolt_init`, `jolt_buffer`, `jolt_step`, …) as the web module
exports them; `bench/native.cpp` is a complete caller. Jolt is built without RTTI or exceptions, as
for the web.

### The compiler's cook

`-DCOOK=ON` builds `joltCook`, the native library the engine's compiler links to cook shapes
(`cook/cook.cpp`), with the same Jolt settings as the web module.

## Layout

| Path            | What                                                                       |
| --------------- | -------------------------------------------------------------------------- |
| `src/`          | the C API over Jolt: world, commands, shapes, filters, contacts and the rest |
| `cook/`         | the native cook the engine's compiler links                                |
| `bench/`        | the native bench, compared with the web module's; never shipped            |
| `JoltPhysics/`  | Jolt Physics, the pinned submodule                                         |
| `CMakeLists.txt` | the one build file: web module, native library, cook and bench            |

## Licence

MIT, see [LICENSE](LICENSE). Jolt Physics is MIT too, copyright 2021 Jorrit Rouwe; its notice is in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and must travel with every build of this
repository, web or native.

Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).
