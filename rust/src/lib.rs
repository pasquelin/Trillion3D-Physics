//! Physics for games, by role: a body says what it is to the game ([`Role`]), and a router picks the
//! engine that runs it. [Jolt Physics](https://github.com/jrouwe/JoltPhysics) is built in.
//!
//! ```no_run
//! use trillion3d_physics::{Body, Config, Motion, Physics, STEP, Shape};
//!
//! # fn main() -> Result<(), trillion3d_physics::Error> {
//! let mut physics = Physics::new(Config::default())?;
//! physics.add(Body {
//!     shape: Shape::Box { half_extents: [10.0, 0.5, 10.0] },
//!     motion: Motion::Static,
//!     ..Body::default()
//! })?;
//! let crate_ = physics.add(Body { position: [0.0, 5.0, 0.0], ..Body::default() })?;
//! for _ in 0..120 {
//!     physics.step(STEP)?;
//! }
//! println!("{:?}", physics.pose(crate_));
//! # Ok(())
//! # }
//! ```
//!
//! # What runs today
//!
//! | Role | In this crate |
//! |---|---|
//! | `Prop` | rigid bodies in Jolt, static, kinematic or dynamic, their contacts, joints and scene queries |
//! | `Debris` | the host's own GPU driver when it gives one; else Jolt, as decorative bodies |
//! | `Character`, `Ragdoll`, `Vehicle`, `Wall`, `Cloth`, `Hair`, `Crowd` | refused with [`Error::UnservedRole`]; raw command words reach what Jolt has for them ([`jolt::Jolt::write`]) |
//!
//! # Debris on the GPU are the host's to run
//!
//! This crate opens no GPU device and depends on no GPU library, so **it has no GPU debris driver**.
//! It ships what one is written from ([`debris`]): the compute shader and the layout of its buffers.
//! A host with a GPU layer implements [`Driver`] over them under the name [`debris::DRIVER`], and
//! gives it in [`Config::drivers`]; debris then go there first. Without one they go to Jolt, and
//! [`Physics::take_notices`] says so once.
//!
//! # One world per process
//!
//! The C library below holds one world, made once and never unmade. The first [`Physics`] opens it;
//! any other is refused with [`Error::WorldTaken`], even after the first is dropped. A [`Physics`]
//! may move to another thread, and takes calls from one thread at a time.

mod body;
mod check;
pub mod debris;
mod driver;
mod error;
mod filter;
pub mod jolt;
mod physics;
mod router;
mod settings;
mod shape;
mod world;

/// The examples of the guide, compiled by `cargo test` so that they follow the code.
#[cfg(doctest)]
#[doc = include_str!("../../docs/rust.md")]
struct Guide;

/// The roles, printed from the one table every language shares (`core/roles.json`).
mod roles {
    include!("../../core/roles.rs");
}

pub use body::{Body, CheckedBody, Motion, State};
pub use driver::{BodyId, Driver, Pose};
pub use error::Error;
pub use filter::{Channels, Filter, channel};
pub use jolt::{Contact, Drive, Hit, Joint, JointId, JointKind, Motor, QueryOptions};
pub use physics::{Config, Physics};
pub use roles::Role;
pub use router::route;
pub use settings::{GRAVITY, STEP};
pub use shape::{Part, Shape};
pub use world::Notice;
