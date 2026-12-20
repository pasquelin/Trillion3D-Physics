//! What the tests on the real Jolt share. A process has one world, so the tests of a file share it,
//! each on ground of its own, far from the others'; one at a time, as `cargo test` runs them on
//! several threads.
#![allow(dead_code)] // Each file uses its own part of it.

use std::sync::{LazyLock, Mutex, MutexGuard};

use trillion3d_physics::{Body, BodyId, Config, Contact, Motion, Physics, STEP, Shape};

static WORLD: LazyLock<Mutex<Physics>> =
    LazyLock::new(|| Mutex::new(Physics::new(Config::default()).expect("the first world")));

/// The shared world, whatever became of a test that held it.
pub fn world() -> MutexGuard<'static, Physics> {
    WORLD.lock().unwrap_or_else(|failed| failed.into_inner())
}

/// Still ground about `x`, its top at a height of 0.
pub fn floor(physics: &mut Physics, x: f32) -> BodyId {
    let shape = Shape::Box {
        half_extents: [10.0, 0.5, 10.0],
    };
    let position = [x, -0.5, 0.0];
    physics
        .add(Body {
            shape,
            position,
            motion: Motion::Static,
            ..Body::default()
        })
        .unwrap()
}

/// A box of one metre, its centre at `height` above the ground.
pub fn boxed(x: f32, height: f32) -> Body {
    Body {
        position: [x, height, 0.0],
        ..Body::default()
    }
}

pub fn run(physics: &mut Physics, seconds: f32) {
    for _ in 0..(seconds / STEP).round() as u32 {
        physics.step(STEP).unwrap();
    }
}

pub fn height(physics: &Physics, id: BodyId) -> f32 {
    physics.pose(id).unwrap().position[1]
}

/// Whether `value` is `wanted` to two centimetres: a contact lets bodies sink half a centimetre.
pub fn near(value: f32, wanted: f32) -> bool {
    (value - wanted).abs() < 0.02
}

/// The place of a body.
pub fn place(physics: &Physics, id: BodyId) -> [f32; 3] {
    physics.pose(id).unwrap().position
}

/// Whether each coordinate is `near` its own.
pub fn all_near(value: [f32; 3], wanted: [f32; 3]) -> bool {
    value.iter().zip(wanted).all(|(v, w)| near(*v, w))
}

/// The contacts of `count` steps, each step's after the last: of `first`, a test's own first body, and
/// of those added since.
pub fn heard(physics: &mut Physics, count: u32, first: BodyId) -> Vec<Contact> {
    (0..count)
        .flat_map(|_| {
            physics.step(STEP).unwrap();
            physics.contacts().to_vec()
        })
        .filter(|contact| kind(contact).1 >= first)
        .collect()
}

/// Whether a contact is an enter, and its two bodies.
pub fn kind(contact: &Contact) -> (bool, BodyId, BodyId) {
    match *contact {
        Contact::Enter { a, b, .. } => (true, a, b),
        Contact::Leave { a, b } => (false, a, b),
    }
}

/// The [`kind`] of each contact.
pub fn kinds(contacts: &[Contact]) -> Vec<(bool, BodyId, BodyId)> {
    contacts.iter().map(kind).collect()
}
