//! The C library's one world, behind a value that only one owner can have.

use std::sync::atomic::{AtomicBool, Ordering};

use super::{Budget, ffi, layout};
use crate::{Error, STEP, settings::RESTITUTION_THRESHOLD};

/// A pose record: `engine id | ASLEEP_BIT`, then position, rotation, linear and angular speed.
pub type Record = [u32; layout::POSE_WORDS as usize];

/// An event record: its type, the engine ids of its two bodies, an impulse and a point.
pub type Event = [u32; layout::EVENT_WORDS as usize];

/// Bytes of scratch memory in a step; one that needs more takes it from the heap.
const TEMP_BYTES: u32 = 16 << 20;
/// The most contact events of one step.
pub const EVENTS: u32 = 4096;
/// The buffers of `jolt_buffer`.
const COMMANDS: u32 = 0;
const POSES: u32 = 1;
const EVENT_RECORDS: u32 = 2;
/// What `jolt_step` answers on a failure.
const FAILED: u32 = u32::MAX;

/// Whether the world was ever opened. It is never unmade, so this is never taken back.
static TAKEN: AtomicBool = AtomicBool::new(false);

/// The right to call the C library. One exists at most in a process (`TAKEN`), and every call needs
/// it exclusively (`&mut`): so no two threads are ever in the library at once. It may move from one
/// thread to another: the one thing the library keeps by thread, the contacts each wrote, lives as
/// long as the process and is read whole after each step (`contacts.cpp`, `replayContacts`).
pub struct Module {
    step: f32,
    /// Pose records the buffer holds: one a slot, the most a step writes.
    records: usize,
}

impl Module {
    pub fn open(budget: &Budget) -> Result<Self, Error> {
        budget.check()?;
        let digest = ffi::jolt_layout_digest();
        if digest != layout::LAYOUT_DIGEST {
            return Err(Error::InvalidConfig(format!(
                "the native library has the word layout {digest}, this crate {}",
                layout::LAYOUT_DIGEST
            )));
        }
        if TAKEN.swap(true, Ordering::AcqRel) {
            return Err(Error::WorldTaken);
        }
        let Budget {
            bodies,
            body_pairs,
            contact_constraints,
            threads,
        } = *budget;
        // SAFETY: `TAKEN` lets one thread pass here, once: no other call is running. The counts are
        // within what Jolt takes (`Budget::check`).
        let refused = unsafe {
            ffi::jolt_init(
                bodies,
                body_pairs,
                contact_constraints,
                TEMP_BYTES,
                threads,
                STEP,
                RESTITUTION_THRESHOLD,
            )
        };
        // Its settings are right, so the world was there: the host's own C or C++ opened it.
        if refused != 0 {
            return Err(Error::WorldTaken);
        }
        // Jolt keeps a slot beside the bodies' for a character's inner capsule.
        let slots = bodies + 1;
        let mut module = Self {
            step: STEP,
            records: slots as usize,
        };
        module
            .buffer(POSES, slots * layout::POSE_WORDS)
            .map_err(Error::InvalidConfig)?;
        module
            .buffer(EVENT_RECORDS, EVENTS * layout::EVENT_WORDS)
            .map_err(Error::InvalidConfig)?;
        Ok(module)
    }

    /// Buffer `which`, at least `words` long: valid until it is asked for again, longer.
    fn buffer(&mut self, which: u32, words: u32) -> Result<*mut u32, String> {
        // SAFETY: the world is open and called by its one owner; `which` is one of the three.
        let at = unsafe { ffi::jolt_buffer(which, words) };
        if at.is_null() {
            Err(format!("no memory for {words} words"))
        } else {
            Ok(at)
        }
    }

    /// Runs `commands`, then one step of the seconds given, or none; answers the pose records it
    /// wrote.
    ///
    /// # Safety
    ///
    /// `commands` is whole commands, each as `layout.h` lays it out: the library reads the counts
    /// and indices in them without a check.
    pub unsafe fn run(
        &mut self,
        commands: &[u32],
        seconds: Option<f32>,
    ) -> Result<&[Record], String> {
        let count = u32::try_from(commands.len())
            .map_err(|_| format!("{} command words are over 32 bits", commands.len()))?;
        let buffer = self.buffer(COMMANDS, count.max(1))?;
        // SAFETY: `buffer` holds `count` words, is the library's own, and so overlaps no slice.
        unsafe { buffer.copy_from_nonoverlapping(commands.as_ptr(), commands.len()) };
        if let Some(seconds) = seconds.filter(|seconds| *seconds != self.step) {
            // SAFETY: the world is open and called by its one owner.
            if unsafe { ffi::jolt_fixed_step(seconds) } != 0 {
                return Err(format!("it takes no step of {seconds} s"));
            }
            self.step = seconds;
        }
        // SAFETY: as above; the buffer holds `count` words, whole commands by this function's own
        // contract, and the poses' holds a record for every slot (`open`).
        let written = unsafe { ffi::jolt_step(count, seconds.unwrap_or(0.0), 1) };
        if written == FAILED {
            // SAFETY: the world is open and called by its one owner.
            let error = unsafe { ffi::jolt_error() };
            return Err(format!("{} in a command", error_name(error)));
        }
        let written = written as usize;
        assert!(written <= self.records, "a step writes one pose a slot");
        let poses = self.buffer(POSES, 0)?;
        // SAFETY: the buffer holds `records` records of plain words, `written` of them just set;
        // the library writes none before its next call, which needs `self` exclusively and so ends
        // this borrow.
        Ok(unsafe { std::slice::from_raw_parts(poses.cast::<Record>(), written) })
    }

    /// The engine ids of the bodies whose shape the last run refused.
    pub fn refused(&mut self) -> Vec<u32> {
        // SAFETY: the world is open and called by its one owner; each `i` is below the count.
        unsafe {
            (0..ffi::jolt_refused_count())
                .map(|i| ffi::jolt_refused(i))
                .collect()
        }
    }

    /// Those the last run left at no finite place: taken out of the world.
    pub fn diverged(&mut self) -> Vec<u32> {
        // SAFETY: the world is open and called by its one owner; each `i` is below the count.
        unsafe {
            (0..ffi::jolt_diverged_count())
                .map(|i| ffi::jolt_diverged(i))
                .collect()
        }
    }

    /// The contact events of the last run.
    pub fn events(&mut self) -> Result<&[Event], String> {
        // SAFETY: the world is open and called by its one owner.
        let count = unsafe { ffi::jolt_event_count() };
        if count == 0 {
            return Ok(&[]);
        }
        let events = self.buffer(EVENT_RECORDS, 0)?;
        // SAFETY: the library counts the records it wrote in this buffer, of plain words; it writes
        // none before its next call, which needs `self` exclusively and so ends this borrow.
        Ok(unsafe { std::slice::from_raw_parts(events.cast::<Event>(), count as usize) })
    }

    /// The enters the last run had no room for, and the leaves, which the next one writes.
    pub fn untold(&mut self) -> (u32, u32) {
        // SAFETY: the world is open and called by its one owner.
        unsafe { (ffi::jolt_dropped_events(), ffi::jolt_owed_leaves()) }
    }

    /// The first body a ray or a swept shape meets.
    pub fn cast(
        &mut self,
        query: &[u32; layout::CAST_WORDS as usize],
    ) -> Option<[u32; layout::HIT_WORDS as usize]> {
        // SAFETY: the world is open and called by its one owner. The buffer holds the one query asked
        // for, and the answer the one hit, of plain words, copied before the next call.
        let hit = unsafe {
            ffi::jolt_cast_buffer(1).copy_from_nonoverlapping(query.as_ptr(), query.len());
            ffi::jolt_cast(1)
                .cast::<[u32; layout::HIT_WORDS as usize]>()
                .read()
        };
        (hit[layout::HIT_AT_BODY as usize] != layout::MISS).then_some(hit)
    }

    /// The engine ids of the bodies a shape overlaps.
    pub fn overlap(&mut self, query: &[u32; layout::OVERLAP_WORDS as usize]) -> Vec<u32> {
        const HIT: usize = layout::OVERLAP_HIT_WORDS as usize;
        // SAFETY: the world is open and called by its one owner; the buffer holds one query.
        let count = unsafe {
            ffi::jolt_overlap_buffer().copy_from_nonoverlapping(query.as_ptr(), query.len());
            ffi::jolt_overlap() as usize
        };
        if count == 0 {
            return Vec::new();
        }
        // SAFETY: the library counts the hits it keeps there, of plain words, until its next query.
        let hits = unsafe {
            std::slice::from_raw_parts(ffi::jolt_overlap_hits().cast::<[u32; HIT]>(), count)
        };
        hits.iter().map(|hit| hit[0]).collect()
    }

    /// The fields of the budget the last step's collision ran out of.
    pub fn overflow(&mut self) -> Vec<&'static str> {
        // SAFETY: the world is open and called by its one owner.
        let bits = unsafe { ffi::jolt_update_error() };
        // In the order of `EPhysicsUpdateError`'s bits; the first is the contact cache, sized by both.
        [
            "body_pairs and contact_constraints",
            "body_pairs",
            "contact_constraints",
        ]
        .into_iter()
        .enumerate()
        .filter(|(bit, _)| bits & (1 << bit) != 0)
        .map(|(_, name)| name)
        .collect()
    }
}

fn error_name(error: u32) -> &'static str {
    match error {
        layout::BODY_LIMIT => "more bodies than its budget",
        layout::UNKNOWN_BODY => "a body it does not hold",
        layout::BAD_SHAPE => "a shape it cannot build",
        layout::BAD_COMMAND => "something it does not take",
        _ => "an unknown error",
    }
}
