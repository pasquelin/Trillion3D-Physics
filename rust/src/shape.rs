//! The shapes a body may have, checked as the game writes them.

use std::sync::Arc;

use crate::{
    Error,
    check::{above, finite, invalid, not_below, unit},
};

#[derive(Clone, Debug, PartialEq)]
pub enum Shape {
    Box {
        half_extents: [f32; 3],
    },
    Sphere {
        radius: f32,
    },
    /// Upright along y: `half_height` is its cylinder's alone, without the two half balls.
    Capsule {
        half_height: f32,
        radius: f32,
    },
    /// Upright along y.
    Cylinder {
        half_height: f32,
        radius: f32,
    },
    /// The convex hull of its points.
    Hull {
        points: Arc<[[f32; 3]]>,
    },
    /// Several shapes that move as one. With a density, matter counts twice where two overlap.
    Compound {
        parts: Arc<[Part]>,
    },
    /// Never dynamic. Each triangle counter-clockwise seen from its front.
    Mesh {
        positions: Arc<[[f32; 3]]>,
        indices: Arc<[[u32; 3]]>,
    },
    /// Static. Heights in metres, row by row along x.
    HeightField {
        /// Heights a side, 3 at least.
        samples: u32,
        /// A quad's width, the height's factor and a quad's depth: the factor from 0, the two others
        /// above it.
        scale: [f32; 3],
        heights: Arc<[f32]>,
        /// Whether each quad is a hole; none is, left out.
        holes: Option<Arc<[bool]>>,
    },
}

/// One shape of a compound, and where it is in the body's frame.
#[derive(Clone, Debug, PartialEq)]
pub struct Part {
    /// A box, a sphere, a capsule or a cylinder.
    pub shape: Shape,
    pub position: [f32; 3],
    /// A quaternion `x, y, z, w`, made a unit one.
    pub rotation: [f32; 4],
}

impl Part {
    /// `shape` at `position`, unturned.
    pub fn at(position: [f32; 3], shape: Shape) -> Self {
        Self {
            shape,
            position,
            rotation: [0.0, 0.0, 0.0, 1.0],
        }
    }
}

/// The most points, triangles or parts of one shape: its command words then count in 32 bits.
const MOST: usize = 1 << 28;
/// The most heights a side of a field, for the same.
const MOST_SAMPLES: u32 = 1 << 14;

impl Shape {
    pub fn name(&self) -> &'static str {
        match self {
            Self::Box { .. } => "box",
            Self::Sphere { .. } => "sphere",
            Self::Capsule { .. } => "capsule",
            Self::Cylinder { .. } => "cylinder",
            Self::Hull { .. } => "hull",
            Self::Compound { .. } => "compound",
            Self::Mesh { .. } => "mesh",
            Self::HeightField { .. } => "height field",
        }
    }

    /// Whether it may be a part of a compound.
    fn is_primitive(&self) -> bool {
        matches!(
            self,
            Self::Box { .. } | Self::Sphere { .. } | Self::Capsule { .. } | Self::Cylinder { .. }
        )
    }

    /// The shape, its parts' rotations made unit ones; an error where a field makes no sense.
    pub(crate) fn checked(self) -> Result<Self, Error> {
        match &self {
            Self::Box { half_extents } => half_extents
                .iter()
                .try_for_each(|half| above("a half extent", *half))?,
            Self::Sphere { radius } => above("radius", *radius)?,
            Self::Capsule {
                half_height,
                radius,
            }
            | Self::Cylinder {
                half_height,
                radius,
            } => {
                above("half_height", *half_height)?;
                above("radius", *radius)?;
            }
            Self::Hull { points } => {
                if !(4..=MOST).contains(&points.len()) {
                    return Err(invalid(format!("a hull has from 4 to {MOST} points")));
                }
                finite("the hull points", points.as_flattened())?;
            }
            Self::Compound { parts } => {
                let parts = parts.iter().map(checked_part).collect::<Result<_, _>>()?;
                return checked_compound(parts);
            }
            Self::Mesh { positions, indices } => check_mesh(positions, indices)?,
            Self::HeightField {
                samples,
                scale,
                heights,
                holes,
            } => check_field(*samples, scale, heights, holes.as_deref())?,
        }
        Ok(self)
    }
}

fn checked_compound(parts: Arc<[Part]>) -> Result<Shape, Error> {
    if !(1..=MOST).contains(&parts.len()) {
        return Err(invalid(format!("a compound has from 1 to {MOST} parts")));
    }
    Ok(Shape::Compound { parts })
}

fn checked_part(part: &Part) -> Result<Part, Error> {
    if !part.shape.is_primitive() {
        let name = part.shape.name();
        return Err(invalid(format!("a compound has no {name} part")));
    }
    finite("a part position", &part.position)?;
    Ok(Part {
        shape: part.shape.clone().checked()?,
        position: part.position,
        rotation: unit("a part rotation", part.rotation)?,
    })
}

fn check_mesh(positions: &[[f32; 3]], indices: &[[u32; 3]]) -> Result<(), Error> {
    if positions.len() > MOST || indices.len() > MOST {
        return Err(invalid(format!(
            "a mesh has over {MOST} vertices or triangles"
        )));
    }
    if indices.is_empty() {
        return Err(invalid("the mesh has no triangle".into()));
    }
    finite("the mesh positions", positions.as_flattened())?;
    let stray = |index: &&u32| **index as usize >= positions.len();
    match indices.as_flattened().iter().find(stray) {
        None => Ok(()),
        Some(index) => Err(invalid(format!(
            "the mesh index {index} names no vertex of its {}",
            positions.len()
        ))),
    }
}

fn check_field(
    samples: u32,
    scale: &[f32; 3],
    heights: &[f32],
    holes: Option<&[bool]>,
) -> Result<(), Error> {
    if !(3..=MOST_SAMPLES).contains(&samples) {
        return Err(invalid(format!(
            "a height field has {samples} samples a side, not from 3 to {MOST_SAMPLES}"
        )));
    }
    let (wanted, quads) = (samples.pow(2) as usize, (samples - 1).pow(2) as usize);
    if heights.len() != wanted {
        let given = heights.len();
        return Err(invalid(format!("heights has {given} values, not {wanted}")));
    }
    if let Some(holes) = holes.filter(|holes| holes.len() != quads) {
        let given = holes.len();
        return Err(invalid(format!("holes has {given} values, not {quads}")));
    }
    // Bodies fall through a field of no width, and through one turned inside out.
    let [width, height, depth] = *scale;
    above("the width in scale", width)?;
    not_below("the height factor in scale", height)?;
    above("the depth in scale", depth)?;
    finite("heights", heights)
}
