//! The Jolt driver: rigid bodies in Jolt Physics, and the raw command words of all the rest.

use std::collections::HashSet;

use crate::{BodyId, CheckedBody, Driver, Error, Motion, Pose, Role, Shape, State};

mod ffi;
mod module;
mod slots;
mod words;

use module::Module;
use slots::Slots;
use words::Words;

/// Every word of `drivers/jolt/world/layout.h`, under its own name, printed as the crate is built:
/// opcodes ([`ADD`](layout::ADD)), shape kinds, flags, and the length and fields of each command.
pub mod layout {
    include!(concat!(env!("OUT_DIR"), "/layout.rs"));
}

/// What the Jolt driver may hold. Its memory is taken as it opens, and grows with its bodies.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budget {
    /// The most bodies at once.
    pub bodies: u32,
    /// The most pairs of bodies near each other in one step.
    pub body_pairs: u32,
    /// The most contacts in one step.
    pub contact_constraints: u32,
    /// The threads a step runs on, the caller's included. The result is the same on any number.
    pub threads: u32,
}

impl Default for Budget {
    fn default() -> Self {
        Self {
            bodies: 16384,
            body_pairs: 65536,
            contact_constraints: 32768,
            threads: 1,
        }
    }
}

impl Budget {
    fn check(&self) -> Result<(), Error> {
        for (name, value, most) in [
            // Jolt names a body in 23 bits, and keeps a slot for a character.
            ("bodies", self.bodies, (1 << 23) - 1),
            ("body_pairs", self.body_pairs, 1 << 20),
            ("contact_constraints", self.contact_constraints, 1 << 20),
            // Jolt splits a step for 32 threads at most (`PhysicsUpdateContext::cMaxConcurrency`).
            ("threads", self.threads, 32),
        ] {
            if !(1..=most).contains(&value) {
                return Err(Error::InvalidConfig(format!(
                    "jolt.{name} is {value}, not from 1 to {most}"
                )));
            }
        }
        Ok(())
    }
}

/// The built-in driver, reached with [`Physics::driver_mut`](crate::Physics::driver_mut).
///
/// It writes the commands of the roles `prop` and `debris`. For any other, which it refuses, a host
/// writes the command words itself ([`write`](Jolt::write)).
pub struct Jolt {
    module: Module,
    budget: Budget,
    slots: Slots,
    words: Words,
    strangers: Vec<[u32; layout::POSE_WORDS as usize]>,
    warnings: Vec<String>,
    warned: HashSet<String>,
}

impl Jolt {
    /// Its name in `core/roles.json`.
    pub const NAME: &str = "jolt";

    pub(crate) fn open(budget: Budget, gravity: [f32; 3]) -> Result<Self, Error> {
        let mut words = Words::default();
        words.gravity(gravity);
        Ok(Self {
            module: Module::open(&budget)?,
            budget,
            slots: Slots::default(),
            words,
            strangers: Vec::new(),
            warnings: Vec::new(),
            warned: HashSet::new(),
        })
    }

    /// Adds raw command words to those the next step runs, after what was asked so far.
    ///
    /// They name a body of this crate by [`engine_id`](Jolt::engine_id), or by its slot
    /// (`engine_id & layout::INDEX_MASK`) where the command takes one. A body they add takes a slot
    /// from the last one down (`bodies - 1` of the [`Budget`]): the driver gives them from 0 up.
    /// What a command names wrongly fails the next step, the commands after it lost.
    ///
    /// # Safety
    ///
    /// `words` is whole commands, each as `drivers/jolt/world/layout.h` lays it out, every count and
    /// index in it true: the library reads past the words, or past a mesh's vertices, otherwise.
    pub unsafe fn write(&mut self, words: &[u32]) {
        self.words.words(words);
    }

    /// The id raw words name a body by; none when Jolt does not hold it.
    pub fn engine_id(&self, id: BodyId) -> Option<u32> {
        self.slots.engine(id)
    }

    /// The pose records the last step wrote of bodies raw words added: the engine id, with
    /// [`ASLEEP_BIT`](layout::ASLEEP_BIT) as it falls asleep, then the bits of its position,
    /// rotation, linear and angular speed. A body at rest writes none.
    pub fn raw_poses(&self) -> &[[u32; layout::POSE_WORDS as usize]] {
        &self.strangers
    }

    /// Runs the waiting commands, then a step of the seconds given, or none, and takes in what it
    /// wrote; answers the bodies whose shape Jolt refused.
    fn run(&mut self, seconds: Option<f32>) -> Result<Vec<BodyId>, String> {
        // SAFETY: the words are whole commands: those `Words` writes are, of bodies whose counts and
        // indices `CheckedBody` holds true, and `write` asks the same of the host's.
        let ran = unsafe { self.module.run(self.words.as_slice(), seconds) };
        let outcome = ran.map(|records| {
            for record in records {
                if !self.slots.take_in(record) {
                    self.strangers.push(*record);
                }
            }
        });
        self.words.clear();
        outcome?;
        for name in self.module.overflow() {
            self.warn(format!(
                "it missed contacts: {name} of its budget is too small"
            ));
        }
        for engine in self.module.diverged() {
            if let Some(id) = self.slots.owner(engine) {
                self.warn(format!(
                    "it lost the body {id}, whose place is no finite number"
                ));
            }
        }
        let refused = self.module.refused();
        Ok(refused
            .into_iter()
            .filter_map(|engine| self.slots.owner(engine))
            .collect())
    }

    fn warn(&mut self, message: String) {
        if self.warned.insert(message.clone()) {
            self.warnings.push(message);
        }
    }

    fn slot(&self, id: BodyId) -> Result<u32, String> {
        self.slots
            .slot(id)
            .ok_or_else(|| format!("it holds no body {id}"))
    }
}

impl Driver for Jolt {
    fn name(&self) -> &'static str {
        Self::NAME
    }

    fn serves(&self, body: &CheckedBody) -> Result<(), String> {
        if !matches!(body.role, Role::Prop | Role::Debris) {
            return Err(format!(
                "this crate has no page for the role \"{}\" yet, only raw command words",
                body.role.name()
            ));
        }
        if body.motion == Motion::Dynamic && matches!(body.shape, Shape::Mesh { .. }) {
            return Err("a mesh is static, never dynamic".into());
        }
        if self.slots.held() == self.budget.bodies as usize {
            return Err(format!("its {} places are taken", self.budget.bodies));
        }
        Ok(())
    }

    fn add(&mut self, id: BodyId, body: &CheckedBody) -> Result<(), String> {
        // The world asked already; a host that calls the driver itself may not have.
        self.serves(body)?;
        if self.slots.slot(id).is_some() {
            return Err(format!("it holds a body {id} already"));
        }
        let engine = self.slots.take(id, body);
        self.words.add(engine, body);
        if body.motion == Motion::Dynamic && !body.asleep {
            self.set_velocity(id, body.linear, Some(body.angular))?;
        }
        if !matches!(body.shape, Shape::Mesh { .. }) {
            return Ok(());
        }
        // Jolt builds a mesh here, and may refuse it: at once, so that its `add` is what fails.
        let refusal = match self.run(None) {
            Ok(refused) if !refused.contains(&id) => return Ok(()),
            Ok(_) => "it refused the mesh: no triangle of it has an area".into(),
            Err(reason) => reason,
        };
        self.remove(id);
        Err(refusal)
    }

    fn remove(&mut self, id: BodyId) {
        if let Some(slot) = self.slots.release(id) {
            self.words.remove(slot);
        }
    }

    fn step(&mut self, seconds: f32) -> Result<(), String> {
        self.strangers.clear();
        for id in self.run(Some(seconds))? {
            self.warn(format!("it refused the shape of the body {id}"));
        }
        Ok(())
    }

    fn pose(&self, id: BodyId) -> Option<Pose> {
        let State {
            position, rotation, ..
        } = *self.slots.state(id)?;
        Some(Pose {
            position,
            rotation,
            exact: true,
        })
    }

    fn state(&self, id: BodyId) -> Option<State> {
        self.slots.state(id).copied()
    }

    fn take_warnings(&mut self) -> Vec<String> {
        std::mem::take(&mut self.warnings)
    }

    fn set_velocity(
        &mut self,
        id: BodyId,
        linear: [f32; 3],
        angular: Option<[f32; 3]>,
    ) -> Result<(), String> {
        let slot = self.slot(id)?;
        self.words.velocity(slot, linear);
        if let Some(angular) = angular {
            self.words.angular_velocity(slot, angular);
        }
        if let Some(state) = self.slots.state_mut(id) {
            state.linear = linear;
            state.angular = angular.unwrap_or(state.angular);
        }
        Ok(())
    }

    fn impulse(
        &mut self,
        id: BodyId,
        impulse: [f32; 3],
        point: Option<[f32; 3]>,
    ) -> Result<(), String> {
        let slot = self.slot(id)?;
        match point {
            Some(point) => self.words.impulse_at(slot, impulse, point),
            None => self.words.impulse(slot, impulse),
        }
        Ok(())
    }

    fn teleport(
        &mut self,
        id: BodyId,
        position: [f32; 3],
        rotation: [f32; 4],
    ) -> Result<(), String> {
        let slot = self.slot(id)?;
        self.words.teleport(slot, position, rotation);
        if let Some(state) = self.slots.state_mut(id) {
            state.position = position;
            state.rotation = rotation;
        }
        Ok(())
    }
}
