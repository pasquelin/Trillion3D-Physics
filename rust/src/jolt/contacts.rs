//! What a step tells of the bodies that asked for their contacts.

use super::{layout, module::Event};
use crate::BodyId;

/// Two bodies that began or ceased to touch in the last step. `a` is the one added first.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Contact {
    Enter {
        a: BodyId,
        b: BodyId,
        /// They pass through each other: one is a sensor, or they sense each other.
        passes: bool,
        /// N·s, estimated before the step solved it; 0 where they pass.
        impulse: f32,
        /// Where they touch, on the surface of one of the two, metres.
        point: [f32; 3],
    },
    Leave {
        a: BodyId,
        b: BodyId,
    },
}

/// The contact in `event`, each body named by `body_of` its engine id: none for a pair with a body
/// it does not name.
pub fn read(event: &Event, body_of: impl Fn(u32) -> Option<BodyId>) -> Option<Contact> {
    let [kind, one, other, impulse, point @ ..] = *event;
    let (one, other) = (body_of(one)?, body_of(other)?);
    let (a, b) = (one.min(other), one.max(other));
    match kind {
        layout::EVENT_END => Some(Contact::Leave { a, b }),
        layout::EVENT_BEGIN | layout::EVENT_OVERLAP => Some(Contact::Enter {
            a,
            b,
            passes: kind == layout::EVENT_OVERLAP,
            impulse: f32::from_bits(impulse),
            point: point.map(f32::from_bits),
        }),
        _ => None,
    }
}
