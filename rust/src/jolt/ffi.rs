//! The C API of `drivers/jolt/`, as far as this crate calls it. All of it but the digest works on
//! the process's one world without a lock: `Module` alone calls it, from one thread at a time.

unsafe extern "C" {
    /// `LAYOUT_DIGEST`, as the library was built with it: a constant, safe to ask at any time.
    pub safe fn jolt_layout_digest() -> u32;
    pub fn jolt_init(
        max_bodies: u32,
        body_pairs: u32,
        contact_constraints: u32,
        temp_bytes: u32,
        threads: u32,
        step: f32,
        restitution_threshold: f32,
    ) -> u32;
    pub fn jolt_buffer(which: u32, words: u32) -> *mut u32;
    pub fn jolt_step(command_words: u32, dt: f32, frame_steps: u32) -> u32;
    pub fn jolt_fixed_step(step: f32) -> u32;
    pub fn jolt_error() -> u32;
    pub fn jolt_update_error() -> u32;
    pub fn jolt_refused_count() -> u32;
    pub fn jolt_refused(i: u32) -> u32;
    pub fn jolt_diverged_count() -> u32;
    pub fn jolt_diverged(i: u32) -> u32;
    pub fn jolt_event_count() -> u32;
    pub fn jolt_dropped_events() -> u32;
    pub fn jolt_owed_leaves() -> u32;
    pub fn jolt_cast_buffer(count: u32) -> *mut u32;
    pub fn jolt_cast(count: u32) -> *const u32;
    pub fn jolt_overlap_buffer() -> *mut u32;
    pub fn jolt_overlap() -> u32;
    pub fn jolt_overlap_hits() -> *const u32;
}
