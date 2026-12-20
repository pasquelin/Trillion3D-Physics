//! Scene queries: what a ray, a swept shape or a still shape meets among the bodies as they are now.

use super::{Jolt, layout, shapes::ShapeWords};
use crate::{
    BodyId, Channels, Error, Shape, channel,
    check::{finite, refused_by, unit},
};

/// The kinds of a query, which `layout.h` numbers in no table (`shapes.cpp`, `queryPrimitive`).
const RAY: u32 = 0;
const SPHERE: u32 = 1;
const BOX: u32 = 2;
const CAPSULE: u32 = 3;

/// What a query meets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct QueryOptions {
    /// The channels whose bodies it meets: every one but the sensors' by default. Debris are never
    /// met.
    pub channels: Channels,
    /// A body it passes through.
    pub ignore: Option<BodyId>,
}

impl Default for QueryOptions {
    fn default() -> Self {
        Self {
            channels: Channels::ALL.without(Channels::of(&[channel::SENSOR])),
            ignore: None,
        }
    }
}

/// What a ray or a swept shape met first.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hit {
    /// The body met; none for one that raw command words added, which has no id and which an overlap
    /// leaves out.
    pub id: Option<BodyId>,
    /// How far along the travel, from 0 to 1.
    pub fraction: f32,
    /// Where it was met, metres.
    pub point: [f32; 3],
    /// Of length 1, out of the body met.
    pub normal: [f32; 3],
}

fn put(words: &mut [u32], at: u32, floats: &[f32]) {
    for (word, value) in words[at as usize..].iter_mut().zip(floats) {
        *word = value.to_bits();
    }
}

/// The kind and the sizes of a shape a query takes.
fn swept(act: &'static str, shape: &Shape) -> Result<(u32, [f32; 3]), Error> {
    let kind = match shape {
        Shape::Sphere { .. } => SPHERE,
        Shape::Box { .. } => BOX,
        Shape::Capsule { .. } => CAPSULE,
        other => {
            let name = other.name();
            return Err(Error::Refused {
                act,
                reason: format!("a query takes a sphere, a box or a capsule, not a {name}"),
            });
        }
    };
    let shape = shape.clone().checked().map_err(refused_by(act))?;
    Ok((kind, ShapeWords::from(&shape).size))
}

impl Jolt {
    pub(crate) fn cast_ray(
        &mut self,
        origin: [f32; 3],
        travel: [f32; 3],
        options: &QueryOptions,
    ) -> Result<Option<Hit>, Error> {
        self.cast("cast_ray", (RAY, [0.0; 3]), origin, travel, options)
    }

    pub(crate) fn cast_shape(
        &mut self,
        shape: &Shape,
        origin: [f32; 3],
        travel: [f32; 3],
        options: &QueryOptions,
    ) -> Result<Option<Hit>, Error> {
        let swept = swept("cast_shape", shape)?;
        self.cast("cast_shape", swept, origin, travel, options)
    }

    fn cast(
        &mut self,
        act: &'static str,
        (kind, size): (u32, [f32; 3]),
        origin: [f32; 3],
        travel: [f32; 3],
        options: &QueryOptions,
    ) -> Result<Option<Hit>, Error> {
        finite("origin", &origin).map_err(refused_by(act))?;
        finite("travel", &travel).map_err(refused_by(act))?;
        if travel == [0.0; 3] {
            let reason = "travel is all zeros".into();
            return Err(Error::Refused { act, reason });
        }
        let mut words = [0; layout::CAST_WORDS as usize];
        words[layout::CAST_AT_KIND as usize] = kind;
        words[layout::CAST_AT_STOP as usize] = layout::CAST_STOP_SOUGHT;
        put(&mut words, layout::CAST_AT_ORIGIN, &origin);
        put(&mut words, layout::CAST_AT_TRAVEL, &travel);
        put(&mut words, layout::CAST_AT_EXTENTS, &size);
        let at = (layout::CAST_AT_SOUGHT, layout::CAST_AT_IGNORED);
        self.seek(act, &mut words, at, options)?;
        let Some(hit) = self.module.cast(&words) else {
            return Ok(None);
        };
        let [_, fraction, x, y, z, nx, ny, nz] = hit.map(f32::from_bits);
        Ok(Some(Hit {
            id: self.slots.owner(hit[0]),
            fraction,
            point: [x, y, z],
            normal: [nx, ny, nz],
        }))
    }

    pub(crate) fn overlap(
        &mut self,
        shape: &Shape,
        position: [f32; 3],
        rotation: [f32; 4],
        options: &QueryOptions,
    ) -> Result<Vec<BodyId>, Error> {
        let (kind, size) = swept("overlap", shape)?;
        finite("position", &position).map_err(refused_by("overlap"))?;
        let rotation = unit("rotation", rotation).map_err(refused_by("overlap"))?;
        let mut words = [0; layout::OVERLAP_WORDS as usize];
        words[layout::OVERLAP_AT_MODE as usize] = layout::OVERLAP_MULTI_SOUGHT;
        words[layout::OVERLAP_AT_SHAPE as usize] = kind;
        put(&mut words, layout::OVERLAP_AT_EXTENTS, &size);
        put(&mut words, layout::OVERLAP_AT_POSITION, &position);
        put(&mut words, layout::OVERLAP_AT_ROTATION, &rotation);
        let at = (layout::OVERLAP_AT_SOUGHT, layout::OVERLAP_AT_IGNORED);
        self.seek("overlap", &mut words, at, options)?;
        let met = self.module.overlap(&words);
        Ok(met
            .into_iter()
            .filter_map(|engine| self.slots.owner(engine))
            .collect())
    }

    /// Writes the channels a query seeks and the body it ignores, then runs the commands that wait,
    /// so that it sees what the game did since the step.
    fn seek(
        &mut self,
        act: &'static str,
        words: &mut [u32],
        (sought, ignored): (u32, u32),
        options: &QueryOptions,
    ) -> Result<(), Error> {
        let [low, high] = options.channels.words();
        words[sought as usize] = low;
        words[sought as usize + 1] = high;
        words[ignored as usize] = match options.ignore {
            None => layout::MISS,
            Some(id) => self.prop(act, id)?.engine,
        };
        if self.words.as_slice().is_empty() {
            return Ok(());
        }
        self.flush(None).map_err(Jolt::failed)
    }
}
