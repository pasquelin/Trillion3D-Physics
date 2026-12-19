# The Rust crate

The crate `trillion3d-physics` is at the root of this repository. Its Rust code is in `rust/`. It
runs Jolt Physics, built from source with the crate. It has no GPU driver: the host writes that one.

**State today:**

- The crate is not published on crates.io. Use it by path or from git.
- The facade handles the roles `prop` and `debris`. Other roles are refused ([roles.md](roles.md)).
- Jolt runs on the calling thread, or on `threads` threads of the Jolt driver's budget.
- A program holds one world, for its whole life ([One world per program](#one-world-per-program)).
- The maintainer checked `cargo clippy` with warnings as errors, `cargo test` with and without the
  `ragdoll` feature, and the example `drop`. The machine was an Apple M2 Max with macOS.
- Linux and Windows have not run yet. The CI runs them ([Build and test](#build-and-test)).

## Requirements

| Need | Detail |
|---|---|
| Rust | 1.86 or newer (`rust-version` in `Cargo.toml`). The edition is 2024. |
| CMake | 3.20 or newer, in the `PATH`. `rust/build.rs` runs it. |
| C++ compiler | one that builds C++17: Clang, GCC or MSVC. |
| Jolt submodule | `JoltPhysics/`. The build stops with a message when it is missing. |
| x86-64 CPU | with AVX2 (see below). An ARM64 CPU, such as the Apple M2, needs nothing. |

Get the submodule in one of two ways:

```sh
git clone --recurse-submodules https://github.com/pasquelin/Trillion3D-Physics.git
# or, in a clone without it:
git submodule update --init
```

**AVX2 on x86.** The build gives Jolt no instruction-set option. Jolt's own CMake file
(`JoltPhysics/Build/CMakeLists.txt`) then turns on AVX2 by default. With it come SSE4.1, SSE4.2,
AVX, LZCNT, TZCNT, F16C and FMADD. `CMakeLists.txt` and `rust/build.rs` do not change them. The
library then needs a CPU with AVX2 to run on x86-64.

**Build rules** (`rust/build.rs`):

- The build always makes the CMake configuration `Distribution`, whatever the Rust profile.
- The build links Jolt and the library `trillion3dPhysics` as static archives.
- The build links the C++ runtime of the target. MSVC objects name their own.
- On docs.rs (`DOCS_RS` is set), the build skips the native library.

## Add the crate to a project

Use a path to a clone that has its submodule:

```toml
[dependencies]
trillion3d-physics = { path = "../Trillion3D-Physics" }
```

Or use git. Cargo then fetches the repository and its submodule:

```toml
[dependencies]
trillion3d-physics = { git = "https://github.com/pasquelin/Trillion3D-Physics" }
```

Do not write `cargo add trillion3d-physics` and expect the registry to answer: the crate is not
there. In code, the crate is `trillion3d_physics`.

The `Cargo.toml` of the crate sets `links = "trillion3dPhysics"`. Cargo then refuses two copies of
the crate in one build.

## Build and test

Run these commands in the repository:

```sh
cargo test                       # with the ragdoll feature
cargo test --no-default-features # without it
cargo run --example drop         # a crate dropped on a floor
```

The CI (`.github/workflows/ci.yml`, job `rust`) runs these steps on `ubuntu-24.04`, `macos-15` and
`windows-2025`:

1. `cargo fmt --check`
2. `cargo clippy --all-targets -- -D warnings`
3. `cargo test`
4. `cargo test --no-default-features`
5. `cargo package`

The test file `rust/tests/one_world.rs` runs in a process of its own, so the one world stays free
for it. The test file `rust/tests/bodies.rs` shares one world between its tests.

## Create a world

`Physics::new(config)` answers a `Result<Physics, Error>`.

```rust
use trillion3d_physics::{Config, Error, Physics, jolt::Budget};

pub fn open() -> Result<Physics, Error> {
    Physics::new(Config {
        gravity: [0.0, -9.8, 0.0],
        jolt: Budget {
            bodies: 4096,
            threads: 2,
            ..Budget::default()
        },
        ..Config::default()
    })
}
```

| Field of `Config` | Meaning | Default |
|---|---|---|
| `gravity` | `[x, y, z]`, m/s². Each number must be finite. | `GRAVITY`, `[0, -9.8, 0]` |
| `jolt` | the `Budget` of the Jolt driver | see below |
| `drivers` | the host's own drivers, beside Jolt | none |

| Field of `Budget` | Meaning | Default | Range |
|---|---|---|---|
| `bodies` | most bodies at once | 16,384 | 1 to 8,388,607 |
| `body_pairs` | most pairs of near bodies in one step | 65,536 | 1 to 1,048,576 |
| `contact_constraints` | most contacts in one step | 32,768 | 1 to 1,048,576 |
| `threads` | threads of a step, the caller's included | 1 | 1 to 32 |

- Jolt takes its memory when `new` runs. The memory grows with the bodies.
- The result of a step is the same on any number of threads.
- A value out of range gives `Error::InvalidConfig`, and takes nothing: the world is still free.

## Add and remove bodies

`physics.add(body)` answers a `BodyId`. The crate never gives an id twice. `physics.remove(id)`
takes a body out, and wakes what rested on it.

```rust
use trillion3d_physics::{Body, BodyId, Error, Motion, Physics, STEP, Shape};

pub fn drop_a_ball(physics: &mut Physics) -> Result<BodyId, Error> {
    physics.add(Body {
        shape: Shape::Box { half_extents: [20.0, 1.0, 20.0] },
        motion: Motion::Static,
        position: [0.0, -1.0, 0.0],
        ..Body::default()
    })?;
    let ball = physics.add(Body {
        shape: Shape::Sphere { radius: 0.3 },
        position: [0.0, 3.0, 0.0],
        ..Body::default()
    })?;
    for _ in 0..180 {
        physics.step(STEP)?; // 180 steps of 1/60 s
    }
    if let Some(pose) = physics.pose(ball) {
        println!("{pose:?}");
    }
    Ok(ball)
}
```

`Body::default()` is a dynamic `prop`: a box of one metre at the origin. These are its fields:

| Field | Meaning | Default |
|---|---|---|
| `role` | picks the driver | `Role::Prop` |
| `shape` | `Box` (`half_extents`), `Sphere` (`radius`), `Capsule` (`half_height`, `radius`), `Mesh` (`positions`, `indices`) | a box of half extents 0.5 |
| `motion` | `Motion::Static` or `Motion::Dynamic` | `Dynamic` |
| `position` | metres | `[0, 0, 0]` |
| `rotation` | quaternion `x, y, z, w`. The crate makes it a unit one. | identity |
| `linear`, `angular` | start speed, m/s and rad/s | zero |
| `asleep` | start at rest | `false` |
| `mass` | kg. With `None`, `density` times the volume. | `None` |
| `density` | kg/m³ | 1000 |
| `friction`, `restitution` | contact values | 0.7 and 0.3 |
| `gravity_scale` | factor on gravity | 1 |
| `damping` | share of speed lost a second, `[linear, angular]` | `[0.01, 0]` |
| `max_angular_velocity` | rad/s | 20 pi |
| `continuous` | swept along its move, so it passes through nothing | `false` |

- A `Capsule` stands upright along y. `half_height` is the half height of its cylinder alone.
- A `Mesh` is static. Each triangle runs counter-clockwise seen from its front.
- A `Mesh` holds `Arc<[[f32; 3]]>` for the vertices and `Arc<[[u32; 3]]>` for the triangles.
- The crate has no height field. The web package has one.
- `add` checks every field first. A field that is not finite, or not above 0 where it must be,
  gives `Error::InvalidBody` with the field's name.

```rust
use std::sync::Arc;

use trillion3d_physics::{Body, Error, Motion, Physics, Shape};

pub fn capsule_and_mesh(physics: &mut Physics) -> Result<(), Error> {
    let corners: Arc<[[f32; 3]]> = vec![
        [-5.0, 0.0, -5.0],
        [-5.0, 0.0, 5.0],
        [5.0, 0.0, 5.0],
        [5.0, 0.0, -5.0],
    ]
    .into();
    physics.add(Body {
        shape: Shape::Mesh {
            positions: corners,
            indices: vec![[0, 1, 2], [0, 2, 3]].into(),
        },
        motion: Motion::Static,
        position: [100.0, 0.0, 0.0],
        ..Body::default()
    })?;
    // On its side: upright, it would stand on a point.
    physics.add(Body {
        shape: Shape::Capsule { half_height: 0.5, radius: 0.25 },
        rotation: [0.0, 0.0, 1.0, 1.0],
        position: [100.0, 1.0, 0.0],
        ..Body::default()
    })?;
    Ok(())
}
```

## Step and read poses

- `physics.step(seconds)` runs one fixed step of every driver. `STEP` is 1/60 s.
- `seconds` must be finite and above 0. Else `step` answers `Error::Refused` with `act: "step"`.
- Call `step` with the same value each time. A new value makes Jolt change its step.
- `physics.pose(id)` answers `Option<Pose>`. It answers `None` for an id no body has.
- `Pose` has `position` (metres), `rotation` (a unit quaternion `x, y, z, w`) and `exact`.
- `exact` is `true` when the body is at that place now. Jolt always gives `true`.
- A driver that cannot read a moving body gives where it started, with `exact: false`.

When one driver fails in a step, the other drivers still step. The step then answers
`Error::Driver`.

## Act on a body

| Call | Effect |
|---|---|
| `physics.set_velocity(id, linear, angular)` | sets the speed, m/s, and the spin, rad/s, when `angular` is `Some` |
| `physics.impulse(id, impulse, point)` | adds an impulse, N·s, at the centre of mass, or at a world `point` |
| `physics.teleport(id, position, rotation)` | puts the body elsewhere, its speed kept. With `None`, the body keeps its turn. |

```rust
use trillion3d_physics::{Body, Error, Physics, STEP};

pub fn act(physics: &mut Physics) -> Result<(), Error> {
    let id = physics.add(Body {
        gravity_scale: 0.0,
        damping: [0.0; 2],
        mass: Some(2.0),
        position: [300.0, 5.0, 0.0],
        ..Body::default()
    })?;
    physics.set_velocity(id, [1.0, 0.0, 0.0], None)?;
    // 2 N·s on 2 kg is 1 m/s more.
    physics.impulse(id, [2.0, 0.0, 0.0], None)?;
    // Away from the centre of mass, an impulse turns the body as well.
    physics.impulse(id, [0.0, 0.0, 2.0], Some([303.0, 5.0, 0.0]))?;
    physics.teleport(id, [300.0, 9.0, 0.0], Some([0.0, 1.0, 0.0, 0.0]))?;
    physics.step(STEP)?;
    physics.remove(id)
}
```

- A `prop` takes all three calls. A static `prop` takes `teleport`, and no speed or impulse.
- A `debris` body takes none of them, on any driver. This is by design: a game written without a
  GPU driver behaves the same with one.
- The three calls write commands that the next step runs.

## Roles and debris

| Role | What the crate does |
|---|---|
| `Prop` | rigid bodies in Jolt: box, sphere, capsule, static mesh |
| `Debris` | the host's GPU driver when the host gives one. Else Jolt. |
| `Character`, `Ragdoll`, `Vehicle`, `Wall`, `Cloth`, `Hair`, `Crowd` | refused with `Error::UnservedRole` |

Debris meet the static world only. They meet neither each other nor the other dynamic bodies. This
holds in Jolt too: the crate adds a debris body to Jolt as a decorative body. A debris body cannot be
static. `add` then gives `Error::InvalidBody`. [roles.md](roles.md) has one section for each role.

```rust
use trillion3d_physics::{Body, Error, Notice, Physics, Role, STEP};

pub fn debris(physics: &mut Physics) -> Result<(), Error> {
    physics.add(Body {
        role: Role::Debris,
        position: [400.0, 3.0, 0.0],
        ..Body::default()
    })?;
    physics.step(STEP)?;
    for notice in physics.take_notices() {
        match notice {
            Notice::Fallback { driver, reason, moved, dropped } => {
                println!("{driver} left: {reason} ({} moved, {} dropped)", moved.len(), dropped.len());
            }
            Notice::Warning { driver, message } => println!("{driver}: {message}"),
        }
    }
    Ok(())
}
```

## Notices

`physics.take_notices()` answers a `Vec<Notice>` and empties it. A notice is about something that no
result told. It is one of two kinds:

| Notice | Meaning |
|---|---|
| `Fallback { driver, reason, moved, dropped }` | bodies do not go to the driver their role prefers. The crate tells each reason once. |
| `Warning { driver, message }` | a driver lost something while it went on. The crate tells each message once. |

- `moved` lists the ids that went on in another driver, from their last known state.
- `dropped` lists the ids that no other driver could take. Those bodies are gone.
- Without a GPU driver, the first `Debris` body gives a `Fallback` for the driver `debris-gpu`. The
  reason is `this host has no such driver`.
- The Jolt driver warns when a budget is too small (`body_pairs`, `contact_constraints`), when it
  loses a body at a place that is no finite number, and when it refuses the shape of a body.

## Errors

`Error` implements `std::error::Error` and `Display`. It also implements `Clone`, `Debug` and
`PartialEq`.

| Error | Cause |
|---|---|
| `WorldTaken` | the program had its one world already |
| `InvalidConfig(String)` | a setting out of range, a driver name the world refuses, or a layout that differs between crate and library |
| `InvalidBody(String)` | a field that makes no sense, a static `Debris` body, a mesh with no triangle or a bad index |
| `UnservedRole { role, drivers }` | no driver takes the body. `drivers` lists each driver of the role with its reason. |
| `UnknownBody(BodyId)` | no body has this id, or it was removed |
| `Refused { act, reason }` | a bad step value, or an act the body cannot take (see below) |
| `Driver { driver, reason }` | a driver failed: a mesh Jolt refuses, a bad raw command |

`Refused` has these causes:

- `set_velocity` or `impulse` on a static body: `a static body takes no speed`.
- `set_velocity`, `impulse` or `teleport` on a `debris` body: `a debris body moves by itself once
  added`.
- A step of `seconds` that is not a finite number above 0.

Other refusals worth knowing:

- A dynamic mesh gives `UnservedRole`. The reason of `jolt` is `a mesh is static, never dynamic`.
- A mesh of no area gives `Driver`, and `add` takes nothing.
- A full Jolt gives `UnservedRole`. The reason of `jolt` is `its N places are taken`.
- A role other than `Prop` and `Debris` gives `UnservedRole`. The reason of `jolt` is `this crate
  has no page for the role "cloth" yet, only raw command words`.

```rust
use trillion3d_physics::{Body, Config, Error, Motion, Physics, Role};

pub fn refusals(physics: &mut Physics) -> Result<(), Error> {
    let floor = physics.add(Body { motion: Motion::Static, ..Body::default() })?;
    match physics.add(Body { role: Role::Cloth, ..Body::default() }) {
        Err(Error::UnservedRole { role, drivers }) => {
            for (driver, reason) in drivers {
                println!("{} refused by {driver}: {reason}", role.name());
            }
        }
        other => println!("{other:?}"),
    }
    match physics.impulse(floor, [0.0, 1.0, 0.0], None) {
        Err(Error::Refused { act, reason }) => println!("{act}: {reason}"),
        other => println!("{other:?}"),
    }
    // A second world is refused, even on another thread.
    assert_eq!(Physics::new(Config::default()).err(), Some(Error::WorldTaken));
    Ok(())
}
```

## One world per program

The C library holds one Jolt world. The first `Physics::new` opens it. The program never unmakes it.

- Any other `Physics::new` gives `Error::WorldTaken`, on any thread.
- This holds after the first `Physics` is dropped. Dropping it frees what the crate holds. The Jolt
  world stays in memory until the program ends.
- This holds if C or C++ code in the same program opened the world first.
- A `Physics` can move to another thread (`Send`). It takes calls from one thread at a time.
- A test suite shares one `Physics` between its tests, for example in a `LazyLock<Mutex<Physics>>`
  (`rust/tests/bodies.rs`).

## The `ragdoll` feature

| Feature | Default | Effect |
|---|---|---|
| `ragdoll` | on | builds the ragdoll module of the Jolt driver (`-DRAGDOLL=ON`) |

Without it, the library refuses the ragdoll commands with `BAD_COMMAND`. With it, raw command words
can reach the ragdoll. The facade refuses the role `Ragdoll` in both cases. Turn the feature off in
your `Cargo.toml`:

```toml
[dependencies]
trillion3d-physics = { path = "../Trillion3D-Physics", default-features = false }
```

## Raw command words

Jolt has code for more than the facade shows. A host writes the command words by hand through the
driver of type `Jolt`:

```rust
use trillion3d_physics::{
    Body, Error, Physics, STEP,
    jolt::{Jolt, layout},
};

pub fn weightless(physics: &mut Physics) -> Result<(), Error> {
    let id = physics.add(Body {
        position: [500.0, 5.0, 0.0],
        ..Body::default()
    })?;
    let jolt = physics.driver_mut::<Jolt>().expect("Jolt is always in the world");
    let slot = jolt.engine_id(id).expect("Jolt holds the body") & layout::INDEX_MASK;
    // SAFETY: GRAVITY_SCALE is three words: its opcode, a slot, a float.
    unsafe { jolt.write(&[layout::GRAVITY_SCALE, slot, 0.0_f32.to_bits()]) };
    physics.step(STEP)
}
```

- `driver_mut::<Jolt>()` answers the Jolt driver. `driver::<Jolt>()` answers it for reading.
- `layout` holds every opcode and field offset of `drivers/jolt/world/layout.h`. `build.rs`
  prints it as Rust when the crate is built.
- `jolt.write(words)` queues whole commands for the next step. It is `unsafe`.
- The caller must pass whole commands, each as `layout.h` lays it out. Every count and index must
  be true. Else the library reads past the words, or past a mesh's vertices.
- `jolt.engine_id(id)` gives the id that raw words use for a body of the facade. The slot is
  `engine_id & layout::INDEX_MASK`.
- A raw body takes a slot from the last one down (`bodies - 1`). The facade takes slots from 0 up.
- `jolt.raw_poses()` gives the pose records that the last step wrote for the bodies of raw words.
- A command the library does not know fails the next step, and the commands after it are lost. The
  step answers `Error::Driver` with a reason such as `something it does not take in a command`.
- The layout may change. The crate refuses a native library of another layout at `Physics::new`
  (`Error::InvalidConfig`).

## GPU debris: the crate ships the data, the host writes the driver

The crate opens no GPU device and depends on no GPU library. **It has no GPU debris driver.** It
ships what such a driver is written from, in the module `trillion3d_physics::debris`:

| Item | What it is |
|---|---|
| `WGSL` | the compute shader (`drivers/debris-gpu/debrisStep.wgsl`) |
| `ENTRY_POINT`, `WORKGROUP_SIZE` | `stepDebris`, and 64 bodies for each workgroup |
| `SHIFT_ENTRY_POINT` | `shiftDebris`: takes `DebrisStep::shift` from the place of each record, once the host moved the origin. It reads the bindings 0 and 3 only. |
| `DebrisRecord` | one body, as the shader reads and writes it. `repr(C)`, 44 floats. It holds the previous pose (`previous_position`, `previous_rotation`). |
| `DebrisStep` | the parameters of one step: gravity, `dt`, count, bounce limit, slop, `shift`, and the view (`sin_half`, `cos_half`, `eye`, `range`, `facing`) |
| `StaticNode`, `StaticTriangle`, `LEAF_BIT` | the trees over the triangles and over the static bodies |
| `StaticBody` | a static body: `at` (where its triangles' corners are measured from), `nodes` (its tree's root) and `triangles` (its first triangle) |
| `SHAPE_*`, `STATE_*` | the values of `DebrisRecord::shape` and `DebrisRecord::state`. `STATE_PAUSED` (3) is a body held still while the view is elsewhere, its speed kept. |
| `DRIVER` | the name `debris-gpu`, that the role `Debris` prefers first |

The shader binds six buffers in group 0:

| Binding | Buffer |
|---|---|
| 0 | uniform: one `DebrisStep` |
| 1 | read: the `StaticNode` trees, one for each static body over its triangles, its root first |
| 2 | read: the `StaticTriangle` list, each body's in the order of its tree's leaves |
| 3 | read and write: the `DebrisRecord` list |
| 4 | read: the `StaticNode` tree over the static bodies, its root first |
| 5 | read: the `StaticBody` list, in the order of that tree's leaves |

A body's tree counts its nodes and its triangles from its own first. A unit test checks that the
layouts equal those of the web driver (`drivers/debris-gpu/debrisLayout.ts`).

To run debris on the GPU, the host does this:

1. Implement `Driver` (a trait of the crate) over the host's own GPU layer.
2. Return `debris::DRIVER` from `name`.
3. Give the driver in `Config::drivers`.

The world then offers debris to this driver first. It uses Jolt when the driver refuses the body, or
when `stopped()` gives a reason. The crate checks the names in `Config::drivers`. It refuses
`jolt`, a name given twice, and a name that no role prefers. The refusal is `Error::InvalidConfig`.

This is the smallest driver. It refuses every body, so every body goes to Jolt:

```rust
use trillion3d_physics::{BodyId, CheckedBody, Config, Driver, Pose, State, debris};

/// A host driver with no GPU behind it: it takes no body.
struct HostDebris;

impl Driver for HostDebris {
    fn name(&self) -> &'static str {
        debris::DRIVER
    }
    fn serves(&self, _body: &CheckedBody) -> Result<(), String> {
        Err("this example runs no GPU".into())
    }
    fn add(&mut self, _id: BodyId, _body: &CheckedBody) -> Result<(), String> {
        Err("this example runs no GPU".into())
    }
    fn remove(&mut self, _id: BodyId) {}
    fn step(&mut self, _seconds: f32) -> Result<(), String> {
        Ok(())
    }
    fn pose(&self, _id: BodyId) -> Option<Pose> {
        None
    }
    fn state(&self, _id: BodyId) -> Option<State> {
        None
    }
}

pub fn config_with_a_host_driver() -> Config {
    Config {
        drivers: vec![Box::new(HostDebris)],
        ..Config::default()
    }
}
```

- The contract is the trait `Driver` in `rust/src/driver.rs`. [extending.md](extending.md#add-a-driver-in-rust) lists its members.
- The host reads its own driver with `physics.driver::<HostDebris>()`, for example to get the
  GPU buffer that the debris are drawn from.
- The crate does not read back GPU records. The host's driver does that, and answers `pose` and
  `state`.
- The web package has such a driver ([web.md](web.md#draw-debris-in-flight)). The Rust crate has
  none. Nothing in the crate runs the shader.

## Limits

- No height field, and no dynamic mesh.
- No role other than `Prop` and `Debris` has a facade. Use raw command words.
- No GPU debris driver in the crate.
- One world per program.
- No Linux or Windows run has passed yet. The CI will run them.
