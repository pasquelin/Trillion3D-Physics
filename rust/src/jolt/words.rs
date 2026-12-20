//! The commands waiting for the next run, as the words `layout.h` lays out.

use std::collections::HashMap;

use super::{layout, shapes::ShapeWords};
use crate::{Channels, CheckedBody, Motion, channel};

/// Motions of ADD, which `layout.h` numbers in no table (`commands.cpp`, `add`).
const STATIC: u32 = 0;
const KINEMATIC: u32 = 1;
const DYNAMIC: u32 = 2;
/// The filters the library defines itself take the first ids (`filters.cpp`, `clearFilters`).
const FIRST_FILTER: usize = 4;

/// The flags that are on, in one word.
fn flags_on<const N: usize>(flags: [(bool, u32); N]) -> u32 {
    flags
        .into_iter()
        .filter(|(on, _)| *on)
        .fold(0, |word, (_, flag)| word | flag)
}

/// The words whose memory is kept from one run to the next, 4 MB: those of one large mesh are not.
pub const KEPT: usize = 1 << 20;

#[derive(Default)]
pub struct Words {
    words: Vec<u32>,
    /// The id of each filter defined, by its words: the library never forgets one.
    filters: HashMap<[u32; 6], u32>,
}

impl Words {
    pub fn as_slice(&self) -> &[u32] {
        &self.words
    }

    /// Forgets the words, their memory kept for the next up to `KEPT`.
    pub fn clear(&mut self) {
        self.words.clear();
        self.words.shrink_to(KEPT);
    }

    pub fn words(&mut self, words: &[u32]) {
        self.words.extend_from_slice(words);
    }

    pub fn floats(&mut self, floats: &[f32]) {
        self.words
            .extend(floats.iter().map(|value| value.to_bits()));
    }

    /// Creates `body` under the id `engine`.
    pub fn add(&mut self, engine: u32, body: &CheckedBody) {
        let motion = match body.motion {
            Motion::Static => STATIC,
            Motion::Kinematic => KINEMATIC,
            Motion::Dynamic => DYNAMIC,
        };
        let filter = self.filter(body);
        let ShapeWords {
            kind,
            size,
            vertices,
            data,
        } = ShapeWords::from(&body.shape);
        let flags = flags_on([
            (body.role.meets_static_only(), layout::DECORATIVE),
            (body.continuous, layout::CCD),
            (body.asleep, layout::ASLEEP),
            (body.sensor, layout::SENSOR),
            (body.tells_contacts(), layout::EVENTS),
        ]);
        let start = self.words.len();
        self.words(&[layout::ADD, engine, motion, filter, kind, flags]);
        self.floats(&body.position);
        self.floats(&body.rotation);
        self.floats(&size);
        // A mass of 0 is the density times the volume.
        self.floats(&[body.mass.unwrap_or(0.0), body.density]);
        self.floats(&[body.friction, body.restitution, body.gravity_scale]);
        self.floats(&body.damping);
        // `CheckedBody` keeps both counts within 32 bits.
        self.words(&[vertices.len() as u32, data.len() as u32]);
        self.floats(&[body.max_angular_velocity]);
        // The centre of mass stays the shape's, and the inertia as it is.
        self.floats(&[0.0, 0.0, 0.0, 1.0, 1.0, 1.0]);
        debug_assert_eq!(self.words.len() - start, layout::ADD_WORDS as usize);
        self.floats(vertices.as_flattened());
        self.words(&data);
    }

    /// The id of the filter of `body`, defined by the first body that has it.
    fn filter(&mut self, body: &CheckedBody) -> u32 {
        let filter = body.filter();
        let debris = body.role.meets_static_only();
        // Debris stop on the static bodies alone, and no query meets them: a GPU's answer none.
        let stops = if debris {
            Channels::of(&[channel::STATIC])
        } else {
            filter.stops
        };
        let switches = flags_on([
            (true, layout::FILTER_PHYSICS),
            (!debris, layout::FILTER_QUERY),
            (body.motion == Motion::Static, layout::FILTER_STILL),
        ]);
        let ([a, b], [c, d]) = (stops.words(), filter.senses.words());
        let words = [filter.channel.into(), switches, a, b, c, d];
        if let Some(id) = self.filters.get(&words) {
            return *id;
        }
        let id = (FIRST_FILTER + self.filters.len()) as u32;
        self.filters.insert(words, id);
        self.words(&[layout::FILTER, id]);
        self.words(&words);
        id
    }

    /// Whether `body` needs one filter more than the library can name.
    pub fn out_of_filters(&self) -> bool {
        FIRST_FILTER + self.filters.len() >= layout::MAX_FILTERS as usize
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

    /// Sends a kinematic body to a place, which it reaches as the next step ends.
    pub fn move_kinematic(&mut self, slot: u32, position: [f32; 3], rotation: [f32; 4]) {
        self.words(&[layout::MOVE_KINEMATIC, slot]);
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
