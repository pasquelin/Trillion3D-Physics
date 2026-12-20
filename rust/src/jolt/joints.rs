//! Joints between two bodies, or a body and the world, as JOINT's words.

use std::{collections::BTreeMap, f32::consts::PI, fmt};

use super::{Jolt, layout, slots::Slot};
use crate::{
    BodyId, Error, Motion,
    check::{above, finite, invalid, refused_by, unit},
};

/// A joint of a [`Physics`](crate::Physics), never given again after its removal.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct JointId(pub(crate) u64);

impl fmt::Display for JointId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

/// What to join, and how.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Joint {
    pub kind: JointKind,
    /// The body held.
    pub a: BodyId,
    /// The body that holds it; none, the world.
    pub b: Option<BodyId>,
    /// Where they are joined, in the world, metres.
    pub point: [f32; 3],
    /// Whether the two bodies still stop each other.
    pub collide: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum JointKind {
    /// Holds every move.
    Fixed,
    /// Lets every turn free.
    Point,
    /// Turns about `axis`.
    Hinge {
        /// In the world.
        axis: [f32; 3],
        /// How far `a` turns from where it is, rad, within a half turn: the least from 0 down, the
        /// most from 0 up.
        limits: Option<[f32; 2]>,
        motor: Option<Motor>,
    },
    /// Slides along `axis`.
    Slider {
        /// In the world.
        axis: [f32; 3],
        /// How far `a` slides from where it is, metres: the least from 0 down, the most from 0 up.
        limits: Option<[f32; 2]>,
        motor: Option<Motor>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Motor {
    pub drive: Drive,
    /// The most it pushes: N·m for a hinge, N for a slider; none, no bound.
    pub max_force: Option<f32>,
}

/// What a motor drives `a` to, as seen from `b`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Drive {
    /// A hinge's, rad/s; a slider's, m/s.
    Velocity(f32),
    /// A hinge's, rad; a slider's, m. By a soft spring: a body far from its hinge swings about it
    /// before it settles.
    Position(f32),
}

struct Held {
    slot: u32,
    /// Its kind's word.
    kind: u32,
    ends: [Option<BodyId>; 2],
}

#[derive(Default)]
pub struct Joints {
    held: BTreeMap<JointId, Held>,
    free: Vec<u32>,
    used: u32,
    last: u64,
}

impl Joints {
    fn take(&mut self, kind: u32, ends: [Option<BodyId>; 2]) -> (JointId, u32) {
        let slot = self.free.pop().unwrap_or_else(|| {
            self.used += 1;
            self.used - 1
        });
        self.last += 1;
        let id = JointId(self.last);
        self.held.insert(id, Held { slot, kind, ends });
        (id, slot)
    }

    /// Forgets the joints of a body that leaves: the library takes them out with it.
    pub fn forget(&mut self, body: BodyId) {
        let free = &mut self.free;
        self.held.retain(|_, joint| {
            let stays = !joint.ends.contains(&Some(body));
            if !stays {
                free.push(joint.slot);
            }
            stays
        });
    }
}

/// A motor's mode, target and bound.
fn motor_words(kind: u32, motor: Option<Motor>) -> Result<(u32, [f32; 2]), Error> {
    let Some(Motor { drive, max_force }) = motor else {
        return Ok((layout::MOTOR_OFF, [0.0; 2]));
    };
    let (mode, target) = match drive {
        Drive::Velocity(speed) => (layout::MOTOR_VELOCITY, speed),
        Drive::Position(place) => (layout::MOTOR_POSITION, place),
    };
    finite("the motor target", &[target])?;
    if kind == layout::HINGE && mode == layout::MOTOR_POSITION && target.abs() > PI {
        return Err(invalid(format!(
            "the motor target is {target}, over a half turn"
        )));
    }
    if let Some(force) = max_force {
        above("max_force", force)?;
    }
    // The library takes 0 for no bound.
    Ok((mode, [target, max_force.unwrap_or(0.0)]))
}

fn limits_of(kind: u32, limits: Option<[f32; 2]>) -> Result<[f32; 2], Error> {
    let most = if kind == layout::HINGE { PI } else { f32::MAX };
    let Some([low, high]) = limits else {
        return Ok([-most, most]);
    };
    if (-most..=0.0).contains(&low) && (0.0..=most).contains(&high) {
        return Ok([low, high]);
    }
    let within = if kind == layout::HINGE {
        ", within a half turn"
    } else {
        ""
    };
    Err(invalid(format!(
        "limits are {low} and {high}: not about 0{within}"
    )))
}

/// `v` turned by the opposite of the unit quaternion `q`.
fn unturned([x, y, z, w]: [f32; 4], v: [f32; 3]) -> [f32; 3] {
    let cross = |a: [f32; 3], b: [f32; 3]| {
        [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ]
    };
    let back = [-x, -y, -z];
    let first = cross(back, v);
    let once = [0, 1, 2].map(|k| 2.0 * (first[k] + w * v[k]));
    let twice = cross(back, once);
    [0, 1, 2].map(|k| v[k] + twice[k])
}

/// A direction at a right angle to the unit `axis`.
fn across(axis: [f32; 3]) -> Result<[f32; 3], Error> {
    let least = (0..3).fold(0, |least, k| {
        if axis[k].abs() < axis[least].abs() {
            k
        } else {
            least
        }
    });
    let mut normal = axis.map(|value| -axis[least] * value);
    normal[least] += 1.0;
    unit("normal", normal)
}

impl Jolt {
    /// Joins two bodies where they are.
    pub(crate) fn add_joint(&mut self, joint: &Joint) -> Result<JointId, Error> {
        let refused = refused_by("add_joint");
        let Joint {
            kind,
            a,
            b,
            point,
            collide,
        } = *joint;
        if Some(a) == b {
            return Err(refused(invalid(
                "a joint holds two different bodies".into(),
            )));
        }
        self.run_many().map_err(Self::failed)?;
        let one = self.prop("add_joint", a)?;
        let other = b.map(|b| self.prop("add_joint", b)).transpose()?;
        if one.motion != Motion::Dynamic && other.is_none_or(|b| b.motion != Motion::Dynamic) {
            return Err(refused(invalid(
                "a joint holds one dynamic body at least".into(),
            )));
        }
        finite("point", &point).map_err(&refused)?;
        let (word, track) = match kind {
            JointKind::Fixed => (layout::FIXED, None),
            JointKind::Point => (layout::POINT, None),
            JointKind::Hinge {
                axis,
                limits,
                motor,
            } => (layout::HINGE, Some((axis, limits, motor))),
            JointKind::Slider {
                axis,
                limits,
                motor,
            } => (layout::SLIDER, Some((axis, limits, motor))),
        };
        let (axis, limits, motor) = match track {
            None => ([1.0, 0.0, 0.0], [0.0; 2], None),
            Some((axis, limits, motor)) => (
                unit("axis", axis).map_err(&refused)?,
                limits_of(word, limits).map_err(&refused)?,
                motor,
            ),
        };
        let (mode, drive) = motor_words(word, motor).map_err(&refused)?;
        let normal = across(axis)?;
        // A frame is in its body's own, the world's where the joint has no body.
        let end = |body: Option<&Slot>| match body {
            None => (layout::MISS, [point, axis, normal]),
            Some(Slot { engine, state, .. }) => {
                let from = [0, 1, 2].map(|k| point[k] - state.position[k]);
                let frame = [from, axis, normal].map(|v| unturned(state.rotation, v));
                (*engine, frame)
            }
        };
        let (a_end, b_end) = (end(Some(one)), end(other));
        let (id, slot) = self.joints.take(word, [Some(a), b]);
        let words = &mut self.words;
        words.words(&[layout::JOINT, slot, word, a_end.0, b_end.0, mode, 0, 0]);
        words.floats(a_end.1.as_flattened());
        words.floats(b_end.1.as_flattened());
        words.floats(&limits);
        // No spring, the motor, then no breaking.
        words.floats(&[0.0, 0.0, drive[0], drive[1], 0.0, 0.0]);
        words.words(&[u32::from(!collide)]);
        Ok(id)
    }

    pub(crate) fn remove_joint(&mut self, id: JointId) -> Result<(), Error> {
        self.run_many().map_err(Self::failed)?;
        let Held { slot, .. } = self
            .joints
            .held
            .remove(&id)
            .ok_or(Error::UnknownJoint(id))?;
        self.joints.free.push(slot);
        self.words.words(&[layout::UNJOINT, slot]);
        Ok(())
    }

    pub(crate) fn set_motor(&mut self, id: JointId, motor: Option<Motor>) -> Result<(), Error> {
        let Held { slot, kind, .. } = *self.joints.held.get(&id).ok_or(Error::UnknownJoint(id))?;
        if kind != layout::HINGE && kind != layout::SLIDER {
            return Err(Error::Refused {
                act: "set_motor",
                reason: "only a hinge or a slider has a motor".into(),
            });
        }
        let (mode, drive) = motor_words(kind, motor).map_err(refused_by("set_motor"))?;
        self.run_many().map_err(Self::failed)?;
        self.words.words(&[layout::MOTOR, slot, mode, 0]);
        self.words.floats(&drive);
        Ok(())
    }
}
