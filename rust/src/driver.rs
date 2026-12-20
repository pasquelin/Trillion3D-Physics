use std::{any::Any, fmt};

use crate::{CheckedBody, State};

/// A body of a [`Physics`](crate::Physics), never given again after its removal.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct BodyId(pub(crate) u64);

impl fmt::Display for BodyId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

/// Where a body is.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pose {
    /// Metres.
    pub position: [f32; 3],
    /// A unit quaternion `x, y, z, w`.
    pub rotation: [f32; 4],
    /// Whether the body is there now: a driver that cannot read a moving body gives where it started.
    pub exact: bool,
}

/// The contract a driver holds: one engine behind it, and no other driver known. Dropping it frees
/// what it holds.
///
/// The world calls [`add`](Driver::add) only for a body [`serves`](Driver::serves) took, and the
/// calls that name a body only for one the driver holds. [`serves`](Driver::serves) refuses a body
/// that asks what the driver cannot do, so that the next one takes it: contacts
/// ([`tells_contacts`](CheckedBody::tells_contacts)) or a sweep (`continuous`) among others.
/// Reasons are whole phrases, shown to people.
pub trait Driver: Any + Send {
    /// The name `core/roles.json` knows it by.
    fn name(&self) -> &'static str;
    /// Whether it takes `body` now; else why not. What it cannot do, it refuses here.
    fn serves(&self, body: &CheckedBody) -> Result<(), String>;
    /// On an error it holds nothing of the body.
    fn add(&mut self, id: BodyId, body: &CheckedBody) -> Result<(), String>;
    fn remove(&mut self, id: BodyId);
    /// One fixed step.
    fn step(&mut self, seconds: f32) -> Result<(), String>;
    fn pose(&self, id: BodyId) -> Option<Pose>;
    /// The last state known of a body: what another driver goes on from.
    fn state(&self, id: BodyId) -> Option<State>;

    /// Why it can hold its bodies no more, none while it can: they then go to the next driver.
    fn stopped(&self) -> Option<String> {
        None
    }
    /// What it lost since the last call without stopping, each told once.
    fn take_warnings(&mut self) -> Vec<String> {
        Vec::new()
    }
    /// Every static body debris stop on, told to each driver, the one that simulates it too.
    fn add_static(&mut self, _id: BodyId, _body: &CheckedBody) {}
    fn remove_static(&mut self, _id: BodyId) {}

    fn set_velocity(
        &mut self,
        _id: BodyId,
        _linear: [f32; 3],
        _angular: Option<[f32; 3]>,
    ) -> Result<(), String> {
        Err(UNABLE.into())
    }
    fn impulse(
        &mut self,
        _id: BodyId,
        _impulse: [f32; 3],
        _point: Option<[f32; 3]>,
    ) -> Result<(), String> {
        Err(UNABLE.into())
    }
    /// Sends a kinematic body to a place, which it reaches as the next step ends.
    fn move_to(
        &mut self,
        _id: BodyId,
        _position: [f32; 3],
        _rotation: [f32; 4],
    ) -> Result<(), String> {
        Err(UNABLE.into())
    }
    fn teleport(
        &mut self,
        _id: BodyId,
        _position: [f32; 3],
        _rotation: [f32; 4],
    ) -> Result<(), String> {
        Err(UNABLE.into())
    }
}

const UNABLE: &str = "its driver cannot do this";
