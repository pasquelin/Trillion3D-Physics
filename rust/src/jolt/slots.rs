//! Which body is in which of Jolt's slots, and the last state Jolt wrote of it.

use std::collections::HashMap;

use super::{layout, module::Record};
use crate::{BodyId, CheckedBody, Motion, State};

/// An engine id is a slot in its low bits, and above them how often the slot was given: a record of
/// a body that left is never read as the one that took its slot.
const GENERATION_SHIFT: u32 = layout::INDEX_MASK.count_ones();
/// The bit above the generations is a record's `ASLEEP_BIT`.
const GENERATIONS: u32 = layout::ASLEEP_BIT >> GENERATION_SHIFT;

pub struct Slot {
    pub engine: u32,
    /// Its body, none once it is free.
    owner: Option<BodyId>,
    pub state: State,
    pub motion: Motion,
    /// Whether it is debris, which takes no joint and no ignoring query.
    debris: bool,
    /// Whether its contacts are told. Debris are heard of only where they ask: a game then hears the
    /// same from a GPU driver, which tells none.
    tells: bool,
}

#[derive(Default)]
pub struct Slots {
    slots: Vec<Slot>,
    by_id: HashMap<BodyId, u32>,
    free: Vec<u32>,
    /// The bodies removed whose last contacts the library has not told, by their engine ids.
    left: HashMap<u32, BodyId>,
}

impl Slots {
    pub fn held(&self) -> usize {
        self.by_id.len()
    }

    /// Gives `body` a slot; answers its engine id.
    pub fn take(&mut self, id: BodyId, body: &CheckedBody) -> u32 {
        let slot = self.free.pop().unwrap_or(self.slots.len() as u32);
        let engine = match self.slots.get(slot as usize) {
            None => slot,
            Some(left) => {
                let generation = ((left.engine >> GENERATION_SHIFT) + 1) % GENERATIONS;
                slot | (generation << GENERATION_SHIFT)
            }
        };
        let taken = Slot {
            engine,
            owner: Some(id),
            // A static body moves no more than one asleep: the web package says the same.
            state: State {
                asleep: body.asleep || body.motion == Motion::Static,
                ..body.state()
            },
            motion: body.motion,
            debris: body.role.meets_static_only(),
            tells: !body.role.meets_static_only() || body.contacts,
        };
        match self.slots.get_mut(slot as usize) {
            None => self.slots.push(taken),
            Some(left) => *left = taken,
        }
        self.by_id.insert(id, slot);
        engine
    }

    /// Frees the slot of a body; answers it.
    pub fn release(&mut self, id: BodyId) -> Option<u32> {
        let slot = self.by_id.remove(&id)?;
        let left = &mut self.slots[slot as usize];
        left.owner = None;
        if left.tells {
            self.left.insert(left.engine, id);
        }
        self.free.push(slot);
        Some(slot)
    }

    pub fn slot(&self, id: BodyId) -> Option<u32> {
        self.by_id.get(&id).copied()
    }

    fn get(&self, id: BodyId) -> Option<&Slot> {
        Some(&self.slots[self.slot(id)? as usize])
    }

    pub fn motion(&self, id: BodyId) -> Option<Motion> {
        Some(self.get(id)?.motion)
    }

    pub fn engine(&self, id: BodyId) -> Option<u32> {
        Some(self.get(id)?.engine)
    }

    /// The slot of a prop; none for debris too, which take on no driver what a prop does.
    pub fn prop(&self, id: BodyId) -> Option<&Slot> {
        self.get(id).filter(|slot| !slot.debris)
    }

    pub fn state(&self, id: BodyId) -> Option<&State> {
        Some(&self.get(id)?.state)
    }

    pub fn state_mut(&mut self, id: BodyId) -> Option<&mut State> {
        let slot = self.slot(id)?;
        Some(&mut self.slots[slot as usize].state)
    }

    /// Notes where a body was put, before Jolt writes any record of it.
    pub fn place(&mut self, id: BodyId, position: [f32; 3], rotation: [f32; 4]) {
        if let Some(state) = self.state_mut(id) {
            state.position = position;
            state.rotation = rotation;
        }
    }

    /// The body of an engine id, none when it is not one of these.
    pub fn owner(&self, engine: u32) -> Option<BodyId> {
        let slot = self.slots.get((engine & layout::INDEX_MASK) as usize)?;
        slot.owner.filter(|_| slot.engine == engine)
    }

    /// The body of an engine id a contact names, there or just removed; none when it tells none.
    pub fn told(&self, engine: u32) -> Option<BodyId> {
        match self.owner(engine) {
            None => self.left.get(&engine).copied(),
            owner => owner.filter(|_| self.slots[(engine & layout::INDEX_MASK) as usize].tells),
        }
    }

    /// Forgets the bodies removed: their last contacts were told.
    pub fn forget_left(&mut self) {
        self.left.clear();
    }

    /// Takes in a pose record; false when it is of no body here.
    pub fn take_in(&mut self, record: &Record) -> bool {
        let engine = record[0] & !layout::ASLEEP_BIT;
        let slot = self.slots.get_mut((engine & layout::INDEX_MASK) as usize);
        let Some(slot) = slot.filter(|slot| slot.owner.is_some() && slot.engine == engine) else {
            return false;
        };
        let [_, px, py, pz, qx, qy, qz, qw, vx, vy, vz, wx, wy, wz] = record.map(f32::from_bits);
        slot.state = State {
            position: [px, py, pz],
            rotation: [qx, qy, qz, qw],
            linear: [vx, vy, vz],
            angular: [wx, wy, wz],
            asleep: record[0] & layout::ASLEEP_BIT != 0,
        };
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Body;

    #[test]
    fn a_record_of_a_body_that_left_is_not_its_successors() {
        let body = CheckedBody::try_from(Body::default()).unwrap();
        let mut slots = Slots::default();
        let (first, second) = (BodyId(1), BodyId(2));
        let left = slots.take(first, &body);
        assert_eq!(slots.release(first), Some(left & layout::INDEX_MASK));
        let mut record = [0; layout::POSE_WORDS as usize];
        record[0] = left;
        assert!(!slots.take_in(&record));
        let taken = slots.take(second, &body);
        assert_eq!(left & layout::INDEX_MASK, taken & layout::INDEX_MASK);
        assert!(!slots.take_in(&record));
        assert_eq!(slots.state(second).unwrap().rotation, [0.0, 0.0, 0.0, 1.0]);
        record[0] = taken | layout::ASLEEP_BIT;
        record[1] = 3.0_f32.to_bits();
        assert!(slots.take_in(&record));
        let state = slots.state(second).unwrap();
        assert_eq!((state.position, state.asleep), ([3.0, 0.0, 0.0], true));
    }

    #[test]
    fn a_slot_given_again_and_again_never_sets_the_asleep_bit() {
        let body = CheckedBody::try_from(Body::default()).unwrap();
        let mut slots = Slots::default();
        for id in 0..300 {
            let engine = slots.take(BodyId(id), &body);
            assert_eq!(engine & (layout::ASLEEP_BIT | layout::INDEX_MASK), 0);
            assert_eq!(slots.owner(engine), Some(BodyId(id)));
            slots.release(BodyId(id));
        }
    }
}
