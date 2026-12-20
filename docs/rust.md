# The Rust crate

The crate `trillion3d-physics` is at the root of this repository. Its Rust code is in `rust/`. It
runs Jolt Physics, built from source with the crate. It has no GPU driver: the host writes that one.

**State today:**

- Install the crate from crates.io with `cargo add trillion3d-physics`. Or build it from a clone.
- The facade handles the roles `prop` and `debris`. Other roles are refused ([roles.md](roles.md)).
- Jolt runs on the calling thread, or on `threads` threads of the Jolt driver's budget.
- A program holds one world, for its whole life ([One world per program](#one-world-per-program)).
- The maintainer checked `cargo clippy` with warnings as errors, `cargo test` with and without the
  `ragdoll` feature, and the example `drop`. The machine was an Apple M2 Max with macOS.
- Linux and Windows have not run yet. The CI runs them ([Build and test](#build-and-test)).

**Contents**

- [Requirements](#requirements)
- [Add the crate to a project](#add-the-crate-to-a-project)
- [Build and test](#build-and-test)
- [Create a world](#create-a-world)
- [Add and remove bodies](#add-and-remove-bodies)
- [Shapes](#shapes)
- [Kinematic bodies](#kinematic-bodies)
- [Step and read poses](#step-and-read-poses)
- [Act on a body](#act-on-a-body)
- [Contacts and sensors](#contacts-and-sensors)
- [Collision filters](#collision-filters)
- [Queries](#queries)
- [Joints](#joints)
- [Roles and debris](#roles-and-debris)
- [Notices](#notices)
- [Errors](#errors)
- [One world per program](#one-world-per-program)
- [The `ragdoll` feature](#the-ragdoll-feature)
- [Raw command words](#raw-command-words)
- [GPU debris: the crate ships the data, the host writes the driver](#gpu-debris-the-crate-ships-the-data-the-host-writes-the-driver)
- [Write a driver](#write-a-driver)
- [Limits](#limits)

## Requirements

| Need | Detail |
|---|---|
| Rust | 1.86 or newer (`rust-version` in `Cargo.toml`). The edition is 2024. |
| CMake | 3.20 or newer, in the `PATH`. `rust/build.rs` runs it. |
| C++ compiler | one that builds C++17: Clang, GCC or MSVC. |
| Jolt submodule | `JoltPhysics/`, for a clone only. The crates.io package holds the Jolt sources it needs. |
| x86-64 CPU | with AVX2 (see below). An ARM64 CPU, such as the Apple M2, needs nothing. |

In a clone, get the submodule in one of two ways:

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

Add it from crates.io:

```sh
cargo add trillion3d-physics
```

Or write the dependency in `Cargo.toml`:

```toml
[dependencies]
trillion3d-physics = "0.1"
```

To change the library, use a path to a clone that has its submodule:

```toml
[dependencies]
trillion3d-physics = { path = "../Trillion3D-Physics" }
```

Or use git. Cargo then fetches the repository and its submodule:

```toml
[dependencies]
trillion3d-physics = { git = "https://github.com/pasquelin/Trillion3D-Physics" }
```

In code, the crate is `trillion3d_physics`.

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
for it. The test files `bodies.rs`, `joints.rs`, `meetings.rs` and `motion.rs` share one world
between their tests (`rust/tests/support/mod.rs`).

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
| `shape` | `Box`, `Sphere`, `Capsule`, `Cylinder`, `Hull`, `Compound`, `Mesh` or `HeightField` ([shapes](#shapes)) | a box of half extents 0.5 |
| `motion` | `Motion::Static`, `Motion::Kinematic` or `Motion::Dynamic` | `Dynamic` |
| `position` | metres | `[0, 0, 0]` |
| `rotation` | quaternion `x, y, z, w`. The crate makes it a unit one. | identity |
| `linear`, `angular` | start speed, m/s and rad/s. A static or kinematic body takes none. | zero |
| `asleep` | start at rest | `false` |
| `mass` | kg. With `None`, `density` times the volume. | `None` |
| `density` | kg/m³ | 1000 |
| `friction`, `restitution` | contact values | 0.7 and 0.3 |
| `gravity_scale` | factor on gravity | 1 |
| `damping` | share of speed lost a second, `[linear, angular]` | `[0.01, 0]` |
| `max_angular_velocity` | rad/s | 20 pi |
| `continuous` | swept along its move, so it passes through nothing. A `prop` is swept only when it asks. Jolt always sweeps `debris`. | `false` |
| `contacts` | the body hears its contacts ([contacts](#contacts-and-sensors)) | `false`, and a sensor always does |
| `sensor` | the body stops nothing and nothing stops it | `false` |
| `filter` | `Option<Filter>`: what the body stops and senses ([filters](#collision-filters)) | `None` |

- `add` checks every field first. A field that is not finite, or not above 0 where it must be,
  gives `Error::InvalidBody` with the field's name.
- Set `continuous` on a `prop` that moves fast, so that it passes through no thin body.
- Jolt sweeps every `debris` body, whatever `continuous` says. The library sets `LinearCast` for the
  flags `CCD` and `DECORATIVE` (`drivers/jolt/world/commands.cpp`). A fast debris body then does
  not pass through a floor of triangles.
- A host driver that cannot sweep or tell contacts refuses a body that asks for them. The body then
  goes to Jolt ([Write a driver](#write-a-driver)).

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

## Shapes

| `Shape` | Fields | Motion it takes |
|---|---|---|
| `Box` | `half_extents` | any |
| `Sphere` | `radius` | any |
| `Capsule` | `half_height`, `radius` | any |
| `Cylinder` | `half_height`, `radius` | any |
| `Hull` | `points`: the convex hull of 4 points or more | any |
| `Compound` | `parts`: 1 part or more, each `Part { shape, position, rotation }` | any |
| `Mesh` | `positions`, `indices` | static or kinematic |
| `HeightField` | `samples`, `scale`, `heights`, `holes` | static |

```rust
use trillion3d_physics::{Body, Error, Motion, Part, Physics, Shape};

pub fn more_shapes(physics: &mut Physics) -> Result<(), Error> {
    let crystal = Shape::Hull {
        points: vec![[-1.0, -1.0, -1.0], [1.0, -1.0, -1.0], [0.0, 1.0, 0.0], [0.0, -1.0, 1.0]].into(),
    };
    let table = Shape::Compound {
        parts: vec![
            Part::at([0.0, 0.1, 0.0], Shape::Box { half_extents: [1.0, 0.1, 1.0] }),
            Part::at([-0.8, -0.5, 0.0], Shape::Cylinder { half_height: 0.5, radius: 0.2 }),
        ]
        .into(),
    };
    let hills = Shape::HeightField {
        samples: 8,
        scale: [1.0, 2.0, 1.0],
        heights: vec![0.5; 64].into(),
        holes: None,
    };
    physics.add(Body { shape: crystal, position: [600.0, 5.0, 0.0], ..Body::default() })?;
    physics.add(Body { shape: table, position: [610.0, 5.0, 0.0], ..Body::default() })?;
    physics.add(Body { shape: hills, motion: Motion::Static, position: [620.0, 0.0, 0.0], ..Body::default() })?;
    Ok(())
}
```

- A `Capsule` and a `Cylinder` stand upright along y. `half_height` is the half height of the
  cylinder alone, without the two half balls of a capsule.
- A `Mesh` holds `Arc<[[f32; 3]]>` for the vertices and `Arc<[[u32; 3]]>` for the triangles. Each
  triangle runs counter-clockwise seen from its front.
- A `Mesh` has one triangle at least. Every index must name a vertex.
- A `Part` is a `Box`, a `Sphere`, a `Capsule` or a `Cylinder`. It has a `position` and a `rotation`
  in the body's frame. `Part::at(position, shape)` makes one without a turn.
- A `Compound` holds no hull, no mesh and no other compound. With a `density`, matter counts twice
  where two parts overlap.
- A `HeightField` has `samples` heights a side, from 3 to 16,384, so `heights` holds `samples`
  squared values. They run row by row along x, in metres.
- `scale` is `[quad width, height factor, quad depth]`. The width and the depth are above 0. The factor
  is 0 or more.
- `holes` is `None`, or one `bool` for each quad: `(samples - 1)` squared values. `true` is a hole.
- A dynamic `Mesh` gives `Error::UnservedRole`. A `HeightField` that is not static gives it too.
- A `Hull` of points on one line or at one point, or a `Mesh` of no area, gives `Error::Driver` at `add`. Jolt refuses it.
  Jolt accepts a `Hull` of points in one plane. It makes a flat plate with two faces and no thickness.
  The world then holds nothing of the body.

## Kinematic bodies

A kinematic body goes where `move_to` sends it. Nothing stops it. It pushes the dynamic bodies in
its way, and it carries the bodies that stand on it.

```rust
use trillion3d_physics::{Body, Error, Motion, Physics, STEP, Shape};

pub fn lift(physics: &mut Physics) -> Result<(), Error> {
    let lift = physics.add(Body {
        shape: Shape::Box { half_extents: [1.0, 0.1, 1.0] },
        motion: Motion::Kinematic,
        position: [700.0, 0.0, 0.0],
        ..Body::default()
    })?;
    for k in 1..=60 {
        physics.move_to(lift, [700.0, k as f32 / 60.0, 0.0], None)?; // the next step takes it there
        physics.step(STEP)?;
    }
    Ok(())
}
```

- `physics.move_to(id, position, rotation)` sets the place that the next step reaches. With `None`,
  the body keeps its turn.
- `pose` shows the new place after that step, not before.
- The body then stays there. Call `move_to` before each step to keep it moving.
- A `teleport` ends a `move_to` that waits.
- A kinematic body takes no speed at `add`: a `linear` or an `angular` that is not zero gives
  `Error::InvalidBody`.
- A `Mesh` may be kinematic. A `HeightField` may not.

## Step and read poses

- `physics.step(seconds)` runs one fixed step of every driver. `STEP` is 1/60 s.
- `seconds` must be finite and above 0. Else `step` answers `Error::Refused` with `act: "step"`.
- Call `step` with the same value each time. A new value makes Jolt change its step.
- `physics.pose(id)` answers `Option<Pose>`. It answers `None` for an id no body has.
- `Pose` has `position` (metres), `rotation` (a unit quaternion `x, y, z, w`) and `exact`.
- `exact` is `true` when the body is at that place now. Jolt always gives `true`.
- A driver that cannot read a moving body gives where it started, with `exact: false`.
- A kinematic body gives the place that `move_to` sent it to, once the step has run.

When one driver fails in a step, the other drivers still step. The step then answers
`Error::Driver`.

## Act on a body

| Call | Effect |
|---|---|
| `physics.set_velocity(id, linear, angular)` | sets the speed, m/s, and the spin, rad/s, when `angular` is `Some` |
| `physics.impulse(id, impulse, point)` | adds an impulse, N·s, at the centre of mass, or at a world `point` |
| `physics.move_to(id, position, rotation)` | sends a kinematic body to a place that it reaches as the next step ends ([Kinematic bodies](#kinematic-bodies)) |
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

- `set_velocity` and `impulse` need a dynamic body. On a static or a kinematic body, they give
  `Error::Refused`: `a static body takes no speed`.
- `move_to` needs a kinematic body. On another body, it gives `Error::Refused`:
  `a dynamic body is not kinematic`.
- `teleport` works on every `prop`, static ones too.
- A `debris` body takes none of them, on any driver. This is by design: a game written without a
  GPU driver behaves the same with one.
- A number that is not finite gives `Error::Refused`. A zero `rotation` does too.
- The calls write commands that the next step runs. If they pass 1 048 576 words, the library runs them
  at once, without a step. Time does not move.

## Contacts and sensors

A body with `contacts: true` hears each body that it begins or ceases to touch. A contact is also
heard when the other body asked for it.

```rust
use trillion3d_physics::{Body, Contact, Error, Motion, Physics, STEP, Shape};

pub fn listen(physics: &mut Physics) -> Result<(), Error> {
    physics.add(Body {
        shape: Shape::Box { half_extents: [1.0, 1.0, 1.0] },
        motion: Motion::Static,
        sensor: true,
        position: [800.0, 0.0, 0.0],
        ..Body::default()
    })?;
    physics.step(STEP)?;
    for contact in physics.contacts() {
        match *contact {
            Contact::Enter { a, b, passes, impulse, point } => {
                println!("{a} {b} {passes} {impulse} {point:?}");
            }
            Contact::Leave { a, b } => println!("leave {a} {b}"),
        }
    }
    Ok(())
}
```

- `physics.contacts()` answers the contacts of the last step, as `&[Contact]`.
- A contact is `Contact::Enter { a, b, passes, impulse, point }` or `Contact::Leave { a, b }`. `a`
  is the body added first.
- `impulse` is in N·s. Jolt estimates it before the step solves the contact. It is 0 when `passes`
  is `true`.
- `point` is a place where the two bodies touch, in metres. It lies on the surface of one of the two.
- `passes` is `true` when the two bodies go through each other: one is a sensor, or they sense each
  other.
- A sensor stops nothing and nothing stops it. It tells what it overlaps, dynamic or kinematic
  bodies alike.
- A body that falls asleep leaves what it touches. It enters again when it wakes.
- A body that you remove leaves what it touched. The next step tells it.
- A `debris` body tells contacts only when it asks with `contacts: true`.
- A `debris` body takes no `sensor` and no `filter`. `add` gives `Error::InvalidBody`.
- A step tells 4,096 contacts at most. The Jolt driver then gives a `Notice::Warning`.

## Collision filters

A body is on one channel, from 0 to 63. It answers each channel by a stop, a sense or nothing. Two
bodies meet by the lesser of their two answers.

| Field of `Filter` | Meaning | Default of `Filter::on(channel)` |
|---|---|---|
| `channel` | the channel the body is on | the argument |
| `stops` | the channels the body stops on, less those it senses | `Channels::ALL` |
| `senses` | the channels the body passes through and reports as contacts | `Channels::NONE` |

The module `channel` names the channels that bodies are on by default: `STATIC` (0), `MOVING` (5)
and `SENSOR` (8). A static body is on `STATIC`. A dynamic or kinematic body is on `MOVING`. A sensor
is on `SENSOR`. Take your own channels from 14 up: the library keeps those below.

```rust
use trillion3d_physics::{Body, Channels, Error, Filter, Physics, Shape, channel};

const GHOST: u8 = 20;

pub fn ghost(physics: &mut Physics) -> Result<(), Error> {
    physics.add(Body {
        shape: Shape::Sphere { radius: 0.3 },
        position: [900.0, 3.0, 0.0],
        contacts: true,
        filter: Some(Filter {
            stops: Channels::of(&[channel::STATIC]),
            senses: Channels::of(&[channel::MOVING]),
            ..Filter::on(GHOST)
        }),
        ..Body::default()
    })?;
    Ok(())
}
```

- `Channels::of(&[...])` builds a set. It panics for a channel over 63. In a constant, that stops
  the build.
- `Channels::ALL` and `Channels::NONE` are the full and the empty sets. `contains` and `without`
  read and cut a set.
- A channel over 63 gives `Error::InvalidBody` at `add`.
- A body that moves cannot be on `channel::STATIC`. `add` gives `Error::InvalidBody`.
- Debris stop on a static body only when it is not a sensor, is on `STATIC` and stops `MOVING`.
- The library never forgets a filter. A world holds 65,532 different filters at most.
  The Jolt driver then refuses a body with the reason `it has no room for one filter more`.

## Queries

Queries read the bodies as they are now. They run the commands that wait, so they see what you did
since the last step. They take `&mut Physics` for that reason.

```rust
use trillion3d_physics::{BodyId, Error, Physics, QueryOptions, Shape};

pub fn look(physics: &mut Physics, ball: BodyId) -> Result<(), Error> {
    let options = QueryOptions { ignore: Some(ball), ..QueryOptions::default() };
    if let Some(hit) = physics.cast_ray([0.0, 10.0, 0.0], [0.0, -20.0, 0.0], &options)? {
        println!("{:?} {} {:?} {:?}", hit.id, hit.fraction, hit.point, hit.normal);
    }
    let sphere = Shape::Sphere { radius: 0.5 };
    let swept = physics.cast_shape(&sphere, [5.0, 9.0, 0.0], [0.0, -10.0, 0.0], &QueryOptions::default())?;
    let slab = Shape::Box { half_extents: [2.0, 0.1, 0.1] };
    let near: Vec<BodyId> = physics.overlap(&slab, [0.0, 0.5, 0.0], [0.0, 0.0, 0.0, 1.0], &options)?;
    println!("{swept:?} {near:?}");
    Ok(())
}
```

| Call | Answer |
|---|---|
| `physics.cast_ray(origin, travel, &options)` | `Result<Option<Hit>, Error>`: the first body that a ray meets |
| `physics.cast_shape(&shape, origin, travel, &options)` | `Result<Option<Hit>, Error>`: the first body that a shape meets, moved without a turn |
| `physics.overlap(&shape, position, rotation, &options)` | `Result<Vec<BodyId>, Error>`: the bodies that the shape overlaps, in no fixed order |

- `travel` is a vector in metres. Its length is the length of the ray. All zeros gives
  `Error::Refused`.
- A `Hit` is `{ id, fraction, point, normal }`. `fraction` goes from 0 to 1 along `travel`. `normal`
  has length 1 and points out of the body met.
- `hit.id` is an `Option<BodyId>`. It is `None` for a body that raw command words added: such a body
  has no id. `overlap` leaves it out.
- `shape` is a `Box`, a `Sphere` or a `Capsule`. Another shape gives `Error::Refused`.
- `options.channels` lists the channels to meet. By default, a query meets every channel but the
  sensors'. A query never meets debris.
- `options.ignore` is the id of a body that the query passes through. It must be a `prop`. Else the
  query gives `Error::Refused`: `no prop has the id 7`.

## Joints

A joint holds a body (`a`) to another body (`b`), or to the world when `b` is `None`. One of the two
bodies at least must be dynamic. Both must be props.

```rust
use trillion3d_physics::{BodyId, Drive, Error, Joint, JointKind, Motor, Physics};

pub fn hang(physics: &mut Physics, door: BodyId, post: BodyId) -> Result<(), Error> {
    let hinge = physics.add_joint(&Joint {
        kind: JointKind::Hinge {
            axis: [0.0, 1.0, 0.0],
            limits: Some([-1.0, 1.0]),
            motor: Some(Motor { drive: Drive::Velocity(1.0), max_force: Some(50.0) }),
        },
        a: door,
        b: Some(post),
        point: [0.0, 0.0, 0.0],
        collide: false,
    })?;
    physics.set_motor(hinge, Some(Motor { drive: Drive::Position(-0.5), max_force: None }))?;
    physics.set_motor(hinge, None)?; // lets the hinge free
    physics.remove_joint(hinge)
}
```

| `JointKind` | What it holds |
|---|---|
| `Fixed` | every move and every turn |
| `Point` | every move. Every turn is free. |
| `Hinge { axis, limits, motor }` | a turn about `axis` |
| `Slider { axis, limits, motor }` | a slide along `axis` |

- `point` and `axis` are in the world. `point` is where the bodies are joined, in metres. Place the
  bodies first: the joint holds them where they are. The crate makes `axis` a unit vector.
- `limits` is `Some([least, most])`. The range must hold 0: `least` is 0 or less, `most` is 0 or
  more. The bounds are rad for a hinge, within a half turn, and m for a slider.
- Without limits, a hinge turns without end, and a slider slides without bound.
- `Motor { drive, max_force }`. `Drive::Velocity` drives to a speed (rad/s or m/s).
  `Drive::Position` holds a place (rad or m). Both are for `a` as seen from `b`.
- A `Drive::Position` target of a hinge is within a half turn.
- A `Drive::Position` motor is a soft spring: a body far from its hinge swings before it settles.
- `max_force` is in N·m for a hinge and N for a slider. With `None`, the motor has no bound.
- `collide: true` lets the two bodies stop each other. With `false`, they go through each other.
- `add_joint` answers a `JointId`, never given twice. A joint goes with a body that you remove.
- A bad joint gives `Error::Refused` with `act: "add_joint"`: the same body twice, a body that is
  no prop, no dynamic body, limits that do not hold 0, or a motor target that is not finite.
- `set_motor` gives `Error::Refused` on a `Fixed` or a `Point` joint.
  `set_motor` and `remove_joint` give `Error::UnknownJoint` for a joint that is gone.

## Roles and debris

| Role | What the crate does |
|---|---|
| `Prop` | rigid bodies in Jolt: static, kinematic or dynamic, with contacts, filters, queries and joints |
| `Debris` | the host's GPU driver when the host gives one. Else Jolt. |
| `Character`, `Ragdoll`, `Vehicle`, `Wall`, `Cloth`, `Hair`, `Crowd` | refused with `Error::UnservedRole` |

Debris meet the static world only. They meet neither each other nor the other dynamic bodies. This
holds in Jolt too: the crate adds a debris body to Jolt as a decorative body. Jolt sweeps every
decorative body, so a fast debris body does not pass through a floor of triangles. A debris body
cannot be static or kinematic. `add` then gives `Error::InvalidBody`. It takes no `sensor` and no
`filter`. [roles.md](roles.md) has one section for each role.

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
- It also warns when a step tells more contacts than it can hold.

## Errors

`Error` implements `std::error::Error` and `Display`. It also implements `Clone`, `Debug` and
`PartialEq`.

| Error | Cause |
|---|---|
| `WorldTaken` | the program had its one world already |
| `InvalidConfig(String)` | a setting out of range, a driver name the world refuses, or a layout that differs between crate and library |
| `InvalidBody(String)` | a field that makes no sense, a static or kinematic `Debris` body, a mesh with no triangle or a bad index |
| `UnservedRole { role, drivers }` | no driver takes the body. `drivers` lists each driver of the role with its reason. |
| `UnknownBody(BodyId)` | no body has this id, or it was removed |
| `UnknownJoint(JointId)` | no joint has this id, or it was removed, alone or with one of its bodies |
| `Refused { act, reason }` | a bad step value, or an act the body cannot take (see below) |
| `Driver { driver, reason }` | a driver failed: a hull or a mesh Jolt refuses, a bad raw command |

`Refused` has these causes:

- `set_velocity` or `impulse` on a static or a kinematic body: `a static body takes no speed`.
- `move_to` on a body that is not kinematic: `a dynamic body is not kinematic`.
- `set_velocity`, `impulse`, `move_to` or `teleport` on a `debris` body: `a debris body moves by
  itself once added`.
- A number that is not finite in an act, a query or a joint.
- A query or a joint that names a body that is no prop, or that no body has: `no prop has the id 7`.
- A step of `seconds` that is not a finite number above 0.

Other refusals worth knowing:

- A dynamic mesh gives `UnservedRole`. The reason of `jolt` is `a mesh is never dynamic`.
- A height field that is not static gives `UnservedRole`. The reason is `a height field is static
  alone`.
- A hull of points on one line or at one point, or a mesh of no area, gives `Driver`, and `add` takes nothing.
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
  (`rust/tests/support/mod.rs`).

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
- `jolt.write(words)` queues whole commands for the next step. It is `unsafe`. Past 1 048 576 words,
  the library runs them at once, without a step.
- The caller must pass whole commands, each as `layout.h` lays it out. Every count and index must
  be true. Else the library reads past the words, or past a mesh's vertices.
- `jolt.engine_id(id)` gives the id that raw words use for a body of the facade. The slot is
  `engine_id & layout::INDEX_MASK`.
- A raw body takes a slot from the last one down (`bodies - 1`). The facade takes slots from 0 up.
- The crate takes filter ids from 4 up, one for each new filter. Take your own ids from the last one
  down (`layout::MAX_FILTERS - 1`).
- The crate takes joint slots from 0 up. Take your own joint slots from the last one down.
- `jolt.raw_poses()` gives one pose record for each body of raw words. It is the newest record, from
  the last step or from what ran since.
- `move_to` on the Jolt driver refuses a body that is not kinematic.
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

1. Write a `Driver` over the host's own GPU layer ([Write a driver](#write-a-driver)).
2. Return `debris::DRIVER` from `name`.
3. Give the driver in `Config::drivers`.

The world then offers debris to this driver first. It uses Jolt when the driver refuses the body, or
when `stopped()` gives a reason.

- The host reads its own driver with `physics.driver::<HostDebris>()`, for example to get the
  GPU buffer that the debris are drawn from.
- The crate does not read back GPU records. The host's driver does that, and answers `pose` and
  `state`.
- The web package has such a driver ([web.md](web.md#draw-debris-in-flight)). The Rust crate has
  none. Nothing in the crate runs the shader.

## Write a driver

A driver is a type that implements the trait `Driver` (`rust/src/driver.rs`). The trait needs
`Any + Send`. [extending.md](extending.md#add-a-driver-in-rust) lists the steps to add a role.

| Member | Needed | What it does |
|---|---|---|
| `name()` | yes | the name that `core/roles.json` uses |
| `serves(&CheckedBody)` | yes | `Ok(())`, or the reason it refuses this body now |
| `add(id, &CheckedBody)` | yes | a body enters. On an error, the driver holds nothing of it. |
| `remove(id)` | yes | a body leaves |
| `step(seconds)` | yes | one fixed step |
| `pose(id)` | yes | `Option<Pose>`: the place it can give now, and whether it is `exact` |
| `state(id)` | yes | `Option<State>`: the last state known, which another driver goes on from |
| `stopped()` | no | the reason the driver can hold its bodies no more. `None` while it can. |
| `take_warnings()` | no | what it lost without stopping, each told once |
| `add_static(id, &CheckedBody)`, `remove_static(id)` | no | the static bodies that debris stop on |
| `set_velocity`, `impulse`, `move_to`, `teleport` | no | what a game does to a body |

This driver refuses every body, so every body goes to Jolt:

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

**Register it.** Put the driver in `Config::drivers`. `Physics::new` then adds Jolt after it. The
name must be one that a role of `core/roles.json` prefers. Today only `debris-gpu` is such a name.
`Physics::new` gives `Error::InvalidConfig` for `jolt`, for a name given twice, and for a name that
no role prefers.

**How the world picks a driver.** For each driver that the role prefers, in order:

1. The world asks `stopped()`. A reason there counts as a refusal.
2. The world asks `serves(body)`.
3. The first driver that answers `Ok` takes the body with `add`.

If no driver answers `Ok`, `add` gives `Error::UnservedRole` with each driver and its reason. If a
driver that the role prefers refused the body, `take_notices` gives a `Notice::Fallback`.

**What `serves` must refuse.** The body that the driver gets is a `CheckedBody`: every field is
checked, and it dereferences to `Body`. The driver refuses what it cannot do, so that the next
driver takes the body. These are the usual cases:

| The body asks for | The driver refuses it when it |
|---|---|
| `body.tells_contacts()` | tells no contact |
| `body.continuous` | sweeps no body |
| `body.sensor`, or a `body.filter()` | knows no filter or sensor |
| a shape, or a motion | has no code for it |
| a place | has none left |

- A reason is a whole phrase for people to read.
- `serves` runs before each `add`. `add` may check again, as the Jolt driver does.
- A driver that cannot do `set_velocity`, `impulse`, `move_to` or `teleport` leaves the default.
  The default answers `its driver cannot do this`. The caller gets `Error::Refused`.

**`stopped`.** The world asks `stopped()` at each step and at each `add`. When it gives a reason:

1. The world takes each body out of the driver. It reads `state(id)` first. Without a state, it
   uses the state at `add`.
2. The world adds each body to the next driver of its role, from that state.
3. A body that no driver takes is dropped.
4. `take_notices` gives one `Notice::Fallback` with the reason, the `moved` ids and the `dropped` ids.

A stopped driver gets no more `step` calls.

**`take_warnings`.** `take_notices` calls it for each driver. Each message becomes a
`Notice::Warning` with the driver's name. Tell each message once.

**`add_static` and `remove_static`.** The world calls `add_static` on every driver, for each static
body that debris stop on. It calls `remove_static` on every driver when a static body goes. A
`teleport` of a static body calls `remove_static`, then `add_static` again if debris still stop on
it. A driver whose own bodies meet the static ones, such as GPU debris, keeps them for its
collisions. Both calls have an empty default. `remove_static` may name an id that `add_static` never
got.

**`pose` and `exact`.** `Physics::pose` asks the driver that holds the body. `exact: true` means
the body is at that place now. A driver that cannot read a moving body gives where the body
started, with `exact: false`.

Optional members, in the same `impl` as the example above:

```rust,ignore
// Fields added to `HostDebris`: `lost: Option<String>` and `notes: Vec<String>`.
fn stopped(&self) -> Option<String> {
    self.lost.clone()
}
fn take_warnings(&mut self) -> Vec<String> {
    std::mem::take(&mut self.notes)
}
fn add_static(&mut self, id: BodyId, body: &CheckedBody) {
    println!("static body {id}: {:?}", body.shape);
}
fn remove_static(&mut self, id: BodyId) {
    println!("static body {id} left");
}
```

## Limits

What the Rust crate does not offer yet, compared with the web package:

- No GPU debris driver. The crate ships the shader and the layouts only.
- No reader for the triangles of a shape in Jolt (`shapeTriangles` on the web), and no builder for
  the tree of a static body (`staticTree`, `addStaticTree`). A host driver builds its own.
- Contacts, queries and joints run in the Jolt driver only. A host driver has no member for them.
- No role other than `Prop` and `Debris` has a facade. Use raw command words.

Other limits:

- A dynamic mesh is refused, and so is a moving height field.
- One world per program.
- No Linux or Windows run has passed yet. The CI will run them.
