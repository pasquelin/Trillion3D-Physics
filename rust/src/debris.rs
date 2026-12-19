//! What a GPU debris driver is written from: the compute shader and its buffers' layout.
//!
//! **This crate runs none of it.** It has no GPU dependency and no driver under [`DRIVER`]; a host
//! that owns a GPU layer writes one, as `drivers/debris-gpu/` does for the web. The shader's
//! bindings, all in group 0:
//!
//! | Binding | Buffer | Of |
//! |---|---|---|
//! | 0 | uniform | one [`DebrisStep`] |
//! | 1 | storage, read | [`StaticNode`], a tree over each static body's triangles, its root first |
//! | 2 | storage, read | [`StaticTriangle`], each body's in the order of its tree's leaves |
//! | 3 | storage, read and write | [`DebrisRecord`], one per body |
//! | 4 | storage, read | [`StaticNode`], the tree over the static bodies, its root first |
//! | 5 | storage, read | [`StaticBody`], in the order of that tree's leaves |
//!
//! No tree is more than 31 edges deep. A body's tree counts its nodes and its triangles from its own
//! first, so it is written once, wherever it lies in the buffers.
//!
//! One dispatch of [`ENTRY_POINT`] a step, a workgroup for each [`WORKGROUP_SIZE`] bodies.
//! Debris meet the static world alone, so each record is stepped by itself.

/// The name the role `debris` prefers a driver by.
pub const DRIVER: &str = "debris-gpu";
/// The compute shader, printed from `drivers/debris-gpu/debrisStepWgsl.ts`.
pub const WGSL: &str = include_str!("../../drivers/debris-gpu/debrisStep.wgsl");
pub const ENTRY_POINT: &str = "stepDebris";
/// Takes [`DebrisStep::shift`] from the place of each record, once the host moved the origin they are
/// measured from. It reads the bindings 0 and 3 alone.
pub const SHIFT_ENTRY_POINT: &str = "shiftDebris";
pub const WORKGROUP_SIZE: u32 = 64;

/// [`DebrisRecord::shape`]: `half` is its half extents.
pub const SHAPE_BOX: f32 = 0.0;
/// [`DebrisRecord::shape`]: `half` is its radius, then zeros.
pub const SHAPE_SPHERE: f32 = 1.0;
/// [`DebrisRecord::shape`]: `half` is its cylinder's half height along y, its radius, then zero.
pub const SHAPE_CAPSULE: f32 = 2.0;

/// [`DebrisRecord::state`]: no body.
pub const STATE_EMPTY: f32 = 0.0;
/// [`DebrisRecord::state`]: a body the shader steps.
pub const STATE_AWAKE: f32 = 1.0;
/// [`DebrisRecord::state`]: a body at rest, its place exact.
pub const STATE_ASLEEP: f32 = 2.0;
/// [`DebrisRecord::state`]: a body held still while the view is elsewhere, its speed kept.
pub const STATE_PAUSED: f32 = 3.0;

/// A body, as the shader reads and writes it.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct DebrisRecord {
    pub position: [f32; 3],
    /// The most it spins, rad/s.
    pub max_spin: f32,
    pub rotation: [f32; 4],
    pub linear: [f32; 3],
    /// Seconds it has been still.
    pub still: f32,
    pub angular: [f32; 3],
    pub state: f32,
    pub half: [f32; 3],
    pub shape: f32,
    /// One over its inertia about each of its axes, per unit of mass.
    pub inverse_inertia: [f32; 3],
    pub gravity_scale: f32,
    pub friction: f32,
    pub restitution: f32,
    pub linear_damping: f32,
    pub angular_damping: f32,
    /// Its position as `still` began, then a number unused.
    pub still_at: [f32; 4],
    /// Its rotation as `still` began.
    pub still_facing: [f32; 4],
    /// The position the last step started from, then a number unused: its own once at rest.
    pub previous_position: [f32; 4],
    /// The rotation the last step started from.
    pub previous_rotation: [f32; 4],
}

/// The parameters of a step. A view left at zero sees every body.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct DebrisStep {
    pub gravity: [f32; 3],
    /// Seconds.
    pub dt: f32,
    /// The records to step, a whole number.
    pub count: f32,
    /// The approach speed under which nothing bounces, m/s: the web driver gives 10 times `dt`.
    pub bounce_from: f32,
    /// How far a body sinks before a contact pushes it out, metres: the web driver gives 0.005.
    pub slop: f32,
    /// The sine of the view cone's half angle.
    pub sin_half: f32,
    /// How far the origin just moved, read by [`SHIFT_ENTRY_POINT`] alone.
    pub shift: [f32; 3],
    /// The cosine of the view cone's half angle.
    pub cos_half: f32,
    /// The eye, from the origin.
    pub eye: [f32; 3],
    /// How far from the eye a body is simulated, metres; 0, however far.
    pub range: f32,
    /// The unit axis of the view cone.
    pub facing: [f32; 3],
    pub pad: f32,
}

/// A node of a tree: of a static body's, or of the one over the static bodies.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct StaticNode {
    pub low: [f32; 3],
    /// Its first child; of a leaf, its first triangle or static body.
    pub a: u32,
    pub high: [f32; 3],
    /// Its second child; of a leaf, [`LEAF_BIT`] with its count of them.
    pub b: u32,
}

pub const LEAF_BIT: u32 = 0x8000_0000;

/// A static body.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct StaticBody {
    /// Where its triangles' corners are measured from.
    pub at: [f32; 3],
    /// Its tree's root among the nodes.
    pub nodes: u32,
    /// Its first triangle.
    pub triangles: u32,
    pub pad: [u32; 3],
}

/// A triangle of the static world, its corners measured from its body's `at`.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct StaticTriangle {
    pub a: [f32; 3],
    pub friction: f32,
    pub b: [f32; 3],
    pub restitution: f32,
    pub c: [f32; 3],
    /// Its active edges: bit `k`, the edge from corner `k` to the next.
    pub edges: f32,
}

#[cfg(test)]
mod tests {
    use std::mem::{offset_of, size_of};

    use super::*;

    /// The numbers the web driver writes the same buffers by.
    const WEB: &str = include_str!("../../drivers/debris-gpu/debrisLayout.ts");

    fn web_number(name: &str) -> usize {
        let (_, rest) = WEB
            .split_once(&format!("export const {name} = "))
            .expect(name);
        let digits = rest.lines().next().expect(name);
        match digits.strip_prefix("0x") {
            Some(hexadecimal) => usize::from_str_radix(hexadecimal, 16).expect(name),
            None => digits.parse().expect(name),
        }
    }

    /// The `name: number` fields of the table `name`, its comments left out.
    fn web_table(name: &str) -> Vec<(&'static str, usize)> {
        let (_, rest) = WEB
            .split_once(&format!("export const {name} = {{"))
            .expect(name);
        let (table, _) = rest.split_once('}').expect(name);
        table
            .lines()
            .filter(|line| !line.trim_start().starts_with("/**"))
            .flat_map(|line| line.split(','))
            .filter_map(|field| field.split_once(':'))
            .map(|(field, number)| (field.trim(), number.trim().parse().expect(name)))
            .collect()
    }

    #[test]
    fn a_record_has_the_web_drivers_layout() {
        let fields = [
            ("position", offset_of!(DebrisRecord, position)),
            ("maxSpin", offset_of!(DebrisRecord, max_spin)),
            ("rotation", offset_of!(DebrisRecord, rotation)),
            ("linear", offset_of!(DebrisRecord, linear)),
            ("still", offset_of!(DebrisRecord, still)),
            ("angular", offset_of!(DebrisRecord, angular)),
            ("state", offset_of!(DebrisRecord, state)),
            ("half", offset_of!(DebrisRecord, half)),
            ("shape", offset_of!(DebrisRecord, shape)),
            ("invInertia", offset_of!(DebrisRecord, inverse_inertia)),
            ("gravityScale", offset_of!(DebrisRecord, gravity_scale)),
            ("matter", offset_of!(DebrisRecord, friction)),
            ("at", offset_of!(DebrisRecord, still_at)),
            ("facing", offset_of!(DebrisRecord, still_facing)),
            (
                "previousPosition",
                offset_of!(DebrisRecord, previous_position),
            ),
            (
                "previousRotation",
                offset_of!(DebrisRecord, previous_rotation),
            ),
        ];
        assert_eq!(
            web_table("DEBRIS_AT"),
            fields.map(|(name, bytes)| (name, bytes / 4))
        );
        assert_eq!(
            size_of::<DebrisRecord>(),
            4 * web_number("DEBRIS_BODY_FLOATS")
        );
        assert_eq!(
            size_of::<DebrisStep>(),
            4 * web_number("DEBRIS_STEP_FLOATS")
        );
        assert_eq!(size_of::<StaticNode>(), 4 * web_number("STATIC_NODE_WORDS"));
        assert_eq!(size_of::<StaticBody>(), 4 * web_number("STATIC_BODY_WORDS"));
        assert_eq!(
            size_of::<StaticTriangle>(),
            4 * web_number("STATIC_TRIANGLE_FLOATS")
        );
        assert_eq!(LEAF_BIT as usize, web_number("LEAF_BIT"));
    }

    #[test]
    fn a_record_has_the_web_drivers_shapes_and_states() {
        let shapes = [
            ("box", SHAPE_BOX),
            ("sphere", SHAPE_SPHERE),
            ("capsule", SHAPE_CAPSULE),
        ];
        let states = [
            ("empty", STATE_EMPTY),
            ("awake", STATE_AWAKE),
            ("asleep", STATE_ASLEEP),
            ("paused", STATE_PAUSED),
        ];
        assert_eq!(
            web_table("DEBRIS_SHAPE"),
            shapes.map(|(name, value)| (name, value as usize))
        );
        assert_eq!(
            web_table("DEBRIS_STATE"),
            states.map(|(name, value)| (name, value as usize))
        );
    }

    #[test]
    fn the_shader_has_its_entry_point_and_bindings() {
        for name in [ENTRY_POINT, SHIFT_ENTRY_POINT] {
            let entry = format!("@compute @workgroup_size({WORKGROUP_SIZE}) fn {name}(");
            assert!(WGSL.contains(&entry), "{name}");
        }
        for declared in [
            "@binding(0) var<uniform> step:DebrisStep;",
            "@binding(1) var<storage,read> staticNodes:array<StaticNode>;",
            "@binding(2) var<storage,read> staticTriangles:array<StaticTriangle>;",
            "@binding(3) var<storage,read_write> bodies:array<DebrisBody>;",
            "@binding(4) var<storage,read> worldNodes:array<StaticNode>;",
            "@binding(5) var<storage,read> staticBodies:array<StaticBody>;",
        ] {
            assert!(WGSL.contains(declared), "{declared}");
        }
    }
}
