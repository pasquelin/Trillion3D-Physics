//! The commands waiting for the next run, as the words `layout.h` lays out.

use super::layout;
use crate::{CheckedBody, Motion, Shape};

/// Motions of ADD, which `layout.h` numbers in no table (`commands.cpp`, `add`).
const STATIC: u32 = 0;
const DYNAMIC: u32 = 2;
/// The filters the library defines itself (`filters.cpp`, `clearFilters`): still ground that stops
/// all, a loose body, a body that meets the static ones alone.
const FILTER_OF_STATIC: u32 = 0;
const FILTER_OF_MOVING: u32 = 1;
const FILTER_OF_DECORATIVE: u32 = 2;

#[derive(Default)]
pub struct Words(Vec<u32>);

impl Words {
    pub fn as_slice(&self) -> &[u32] {
        &self.0
    }

    /// Forgets the words, their memory kept for the next.
    pub fn clear(&mut self) {
        self.0.clear();
    }

    pub fn words(&mut self, words: &[u32]) {
        self.0.extend_from_slice(words);
    }

    fn floats(&mut self, floats: &[f32]) {
        self.0.extend(floats.iter().map(|value| value.to_bits()));
    }

    /// Creates `body` under the id `engine`.
    pub fn add(&mut self, engine: u32, body: &CheckedBody) {
        let debris = body.role.meets_static_only();
        let (motion, filter) = match body.motion {
            Motion::Static => (STATIC, FILTER_OF_STATIC),
            Motion::Dynamic if debris => (DYNAMIC, FILTER_OF_DECORATIVE),
            Motion::Dynamic => (DYNAMIC, FILTER_OF_MOVING),
        };
        let (kind, size) = match &body.shape {
            Shape::Box { half_extents } => (layout::BOX, *half_extents),
            Shape::Sphere { radius } => (layout::SPHERE, [*radius, 0.0, 0.0]),
            Shape::Capsule {
                half_height,
                radius,
            } => (layout::CAPSULE, [*half_height, *radius, 0.0]),
            Shape::Mesh { .. } => (layout::TRIANGLES, [0.0; 3]),
        };
        let (positions, indices): (&[[f32; 3]], &[[u32; 3]]) = match &body.shape {
            Shape::Mesh { positions, indices } => (&positions[..], &indices[..]),
            _ => (&[], &[]),
        };
        let mut flags = 0;
        for (on, flag) in [
            (debris, layout::DECORATIVE),
            (body.continuous, layout::CCD),
            (body.asleep, layout::ASLEEP),
        ] {
            flags |= if on { flag } else { 0 };
        }
        let start = self.0.len();
        self.words(&[layout::ADD, engine, motion, filter, kind, flags]);
        self.floats(&body.position);
        self.floats(&body.rotation);
        self.floats(&size);
        // A mass of 0 is the density times the volume.
        self.floats(&[body.mass.unwrap_or(0.0), body.density]);
        self.floats(&[body.friction, body.restitution, body.gravity_scale]);
        self.floats(&body.damping);
        // Vertices, then indices: `CheckedBody` keeps both counts within 32 bits.
        self.words(&[positions.len() as u32, indices.as_flattened().len() as u32]);
        self.floats(&[body.max_angular_velocity]);
        // The centre of mass stays the shape's, and the inertia as it is.
        self.floats(&[0.0, 0.0, 0.0, 1.0, 1.0, 1.0]);
        debug_assert_eq!(self.0.len() - start, layout::ADD_WORDS as usize);
        self.floats(positions.as_flattened());
        self.words(indices.as_flattened());
    }

    /// Removes a body for good; what rested on it is woken.
    pub fn remove(&mut self, slot: u32) {
        self.words(&[layout::REMOVE, slot | layout::REMOVE_WAKES]);
    }

    pub fn teleport(&mut self, slot: u32, position: [f32; 3], rotation: [f32; 4]) {
        self.words(&[layout::TELEPORT, slot]);
        self.floats(&position);
        self.floats(&rotation);
    }

    pub fn velocity(&mut self, slot: u32, linear: [f32; 3]) {
        self.words(&[layout::VELOCITY, slot]);
        self.floats(&linear);
    }

    pub fn angular_velocity(&mut self, slot: u32, angular: [f32; 3]) {
        self.words(&[layout::ANGULAR_VELOCITY, slot]);
        self.floats(&angular);
    }

    pub fn impulse(&mut self, slot: u32, impulse: [f32; 3]) {
        self.words(&[layout::IMPULSE, slot]);
        self.floats(&impulse);
    }

    /// An impulse at a point of the world: it turns the body as well.
    pub fn impulse_at(&mut self, slot: u32, impulse: [f32; 3], point: [f32; 3]) {
        self.words(&[layout::IMPULSE_AT, slot]);
        self.floats(&impulse);
        self.floats(&point);
    }

    pub fn gravity(&mut self, gravity: [f32; 3]) {
        self.words(&[layout::GRAVITY]);
        self.floats(&gravity);
    }
}
