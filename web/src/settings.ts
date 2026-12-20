// What every driver simulates by, unless the game says otherwise.

/** The Earth's gravity, m/s². */
export const GRAVITY = [0, -9.8, 0] as const
/** The fixed step, seconds. */
export const STEP = 1 / 60
/** Below this landing speed over one step, m/s², nothing bounces. */
export const RESTITUTION_THRESHOLD = 10
/** How far bodies sink into each other before their contacts push them apart, metres. */
export const PENETRATION_SLOP = 0.005
