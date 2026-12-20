//! The Jolt driver: rigid bodies in Jolt Physics, and the raw command words of all the rest.

use std::collections::{BTreeMap, HashMap, HashSet, hash_map::Entry};

use crate::{BodyId, Error};

mod budget;
mod contacts;
mod driver;
mod ffi;
mod joints;
mod module;
mod queries;
mod shapes;
mod slots;
mod words;

pub use budget::Budget;
pub use contacts::Contact;
pub use joints::{Drive, Joint, JointId, JointKind, Motor};
pub use queries::{Hit, QueryOptions};

use joints::Joints;
use module::{EVENTS, Module};
use slots::{Slot, Slots};
use words::Words;

/// Every word of `drivers/jolt/world/layout.h`, under its own name, printed as the crate is built:
/// opcodes ([`ADD`](layout::ADD)), shape kinds, flags, and the length and fields of each command.
pub mod layout {
    include!(concat!(env!("OUT_DIR"), "/layout.rs"));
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
    joints: Joints,
    /// Where the next step takes the kinematic bodies sent somewhere.
    sent: BTreeMap<BodyId, ([f32; 3], [f32; 4])>,
    /// The contacts of the last step, and those told since.
    contacts: Vec<Contact>,
    newer: Vec<Contact>,
    /// The records of the bodies of raw words, and where each one's is, by its engine id.
    strangers: Vec<[u32; layout::POSE_WORDS as usize]>,
    stranger_at: HashMap<u32, usize>,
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
            joints: Joints::default(),
            sent: BTreeMap::new(),
            contacts: Vec::new(),
            newer: Vec::new(),
            strangers: Vec::new(),
            stranger_at: HashMap::new(),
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

    /// The pose records written of bodies raw words added, by the last step and by what ran since, the
    /// newest of each body: the engine id, with [`ASLEEP_BIT`](layout::ASLEEP_BIT) as it falls
    /// asleep, then the bits of its position, rotation, linear and angular speed. A body at rest
    /// writes none.
    pub fn raw_poses(&self) -> &[[u32; layout::POSE_WORDS as usize]] {
        &self.strangers
    }

    pub(crate) fn contacts(&self) -> &[Contact] {
        &self.contacts
    }

    /// Runs the waiting commands, then a step of the seconds given, or none, and takes in what it
    /// wrote; answers the bodies whose shape Jolt refused.
    fn run(&mut self, seconds: Option<f32>) -> Result<Vec<BodyId>, String> {
        // SAFETY: the words are whole commands: those `Words` writes are, of bodies whose counts and
        // indices `CheckedBody` holds true, and `write` asks the same of the host's.
        let ran = unsafe { self.module.run(self.words.as_slice(), seconds) };
        let outcome = ran.map(|records| {
            for record in records {
                if self.slots.take_in(record) {
                    continue;
                }
                match self.stranger_at.entry(record[0] & !layout::ASLEEP_BIT) {
                    Entry::Occupied(at) => self.strangers[*at.get()] = *record,
                    Entry::Vacant(at) => {
                        at.insert(self.strangers.len());
                        self.strangers.push(*record);
                    }
                }
            }
        });
        self.words.clear();
        outcome?;
        for event in self.module.events()? {
            let contact = contacts::read(event, |engine| self.slots.told(engine));
            self.newer.extend(contact);
        }
        let (dropped, owed) = self.module.untold();
        if owed == 0 {
            self.slots.forget_left();
        }
        if dropped > 0 {
            self.warn(format!("it lost contacts: a step tells {EVENTS} at most"));
        }
        for name in self.module.overflow() {
            self.warn(format!(
                "it missed contacts: {name} of its budget is too small"
            ));
        }
        for engine in self.module.diverged() {
            if let Some(id) = self.slots.owner(engine) {
                // Said once as it is, its body taken out: not kept to be told from the next.
                self.warnings.push(format!(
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

    /// Runs them, and warns of each body whose shape Jolt refused.
    fn flush(&mut self, seconds: Option<f32>) -> Result<(), String> {
        for id in self.run(seconds)? {
            self.warn_refused(id);
        }
        Ok(())
    }

    /// Runs the waiting commands once they are many: a host that writes without a step, its world
    /// paused, would have them grow for ever.
    fn run_many(&mut self) -> Result<(), String> {
        if self.words.as_slice().len() > words::KEPT {
            self.flush(None)?;
        }
        Ok(())
    }

    fn write_speed(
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

    fn warn_refused(&mut self, id: BodyId) {
        self.warnings
            .push(format!("it refused the shape of the body {id}"));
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

    /// A prop, for what `act` does to no debris, on any driver.
    fn prop(&self, act: &'static str, id: BodyId) -> Result<&Slot, Error> {
        self.slots.prop(id).ok_or_else(|| Error::Refused {
            act,
            reason: format!("no prop has the id {id}"),
        })
    }

    fn failed(reason: String) -> Error {
        Error::Driver {
            driver: Self::NAME.into(),
            reason,
        }
    }
}
