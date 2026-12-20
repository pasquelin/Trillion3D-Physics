//! A shape as ADD, a compound's part and a query carry it.

use std::borrow::Cow;

use super::layout;
use crate::{Part, Shape};

/// A kind, its three sizes, then its vertices and its data words.
pub struct ShapeWords<'a> {
    pub kind: u32,
    pub size: [f32; 3],
    pub vertices: &'a [[f32; 3]],
    pub data: Cow<'a, [u32]>,
}

impl<'a> From<&'a Shape> for ShapeWords<'a> {
    fn from(shape: &'a Shape) -> Self {
        let mut words = Self {
            kind: 0,
            size: [0.0; 3],
            vertices: &[],
            data: Cow::Borrowed(&[]),
        };
        (words.kind, words.size) = match shape {
            Shape::Box { half_extents } => (layout::BOX, *half_extents),
            Shape::Sphere { radius } => (layout::SPHERE, [*radius, 0.0, 0.0]),
            Shape::Capsule {
                half_height,
                radius,
            } => (layout::CAPSULE, [*half_height, *radius, 0.0]),
            Shape::Cylinder {
                half_height,
                radius,
            } => (layout::CYLINDER, [*half_height, *radius, 0.0]),
            Shape::Hull { points } => {
                words.vertices = points;
                (layout::HULL, words.size)
            }
            Shape::Compound { parts } => {
                words.data = Cow::Owned(parts.iter().flat_map(part).collect());
                (layout::COMPOUND, words.size)
            }
            Shape::Mesh { positions, indices } => {
                words.vertices = positions;
                words.data = Cow::Borrowed(indices.as_flattened());
                (layout::TRIANGLES, words.size)
            }
            Shape::HeightField {
                samples,
                scale,
                heights,
                holes,
            } => {
                words.data = Cow::Owned(field(*samples, heights, holes.as_deref()));
                (layout::HEIGHT_FIELD, *scale)
            }
        };
        words
    }
}

/// A compound's part: its kind and sizes, then its place.
fn part(part: &Part) -> impl Iterator<Item = u32> {
    let ShapeWords { kind, size, .. } = ShapeWords::from(&part.shape);
    let (position, rotation) = (part.position, part.rotation);
    let floats = size.into_iter().chain(position).chain(rotation);
    std::iter::once(kind).chain(floats.map(f32::to_bits))
}

/// A height field's data: its counts, one material of the body's own matter, its heights, then its
/// quads' material ranks.
fn field(samples: u32, heights: &[f32], holes: Option<&[bool]>) -> Vec<u32> {
    let own = f32::NAN.to_bits();
    let mut data = vec![samples, 1, own, own];
    data.extend(heights.iter().map(|height| height.to_bits()));
    let quads = (samples - 1).pow(2) as usize;
    match holes {
        None => data.resize(data.len() + quads, 0),
        Some(holes) => data.extend(
            holes
                .iter()
                .map(|hole| if *hole { layout::HEIGHT_FIELD_HOLE } else { 0 }),
        ),
    }
    data
}
