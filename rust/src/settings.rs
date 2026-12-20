//! What every driver simulates by, unless the game says otherwise; the web package has the same.

/// The Earth's gravity, m/s².
pub const GRAVITY: [f32; 3] = [0.0, -9.8, 0.0];
/// The fixed step, seconds.
pub const STEP: f32 = 1.0 / 60.0;
/// Below this landing speed over one step, m/s², nothing bounces.
pub(crate) const RESTITUTION_THRESHOLD: f32 = 10.0;
