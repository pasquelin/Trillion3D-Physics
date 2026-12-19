//! A body as the game writes it, and as the drivers read it: every field checked.

use std::{ops::Deref, sync::Arc};

use crate::{Error, Role};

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
    /// Static. Each triangle counter-clockwise seen from its front.
    Mesh {
        positions: Arc<[[f32; 3]]>,
        indices: Arc<[[u32; 3]]>,
    },
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Motion {
    Static,
    #[default]
    Dynamic,
}

/// Where a body is and how it moves.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct State {
    /// Metres.
    pub position: [f32; 3],
    /// A quaternion `x, y, z, w`.
    pub rotation: [f32; 4],
    /// m/s.
    pub linear: [f32; 3],
    /// rad/s about the world's axes.
    pub angular: [f32; 3],
    pub asleep: bool,
}

impl State {
    /// The state with its rotation made a unit one; an error when a number of it is not finite.
    fn checked(self) -> Result<Self, Error> {
        finite("position", &self.position)?;
        finite("linear", &self.linear)?;
        finite("angular", &self.angular)?;
        Ok(Self {
            rotation: unit(self.rotation)?,
            ..self
        })
    }
}

/// What to add to the world. The default is a dynamic prop, a box of one metre at the origin.
#[derive(Clone, Debug, PartialEq)]
pub struct Body {
    /// What it is to the game, which picks its driver.
    pub role: Role,
    pub shape: Shape,
    pub motion: Motion,
    /// Metres.
    pub position: [f32; 3],
    /// A quaternion `x, y, z, w`, made a unit one.
    pub rotation: [f32; 4],
    /// m/s.
    pub linear: [f32; 3],
    /// rad/s about the world's axes.
    pub angular: [f32; 3],
    pub asleep: bool,
    /// Kilograms; none, `density` times its volume.
    pub mass: Option<f32>,
    /// kg/m³.
    pub density: f32,
    pub friction: f32,
    pub restitution: f32,
    pub gravity_scale: f32,
    /// Share of its speed lost a second, linear then angular.
    pub damping: [f32; 2],
    /// rad/s.
    pub max_angular_velocity: f32,
    /// Swept along its move, so that it passes through nothing however fast it goes.
    pub continuous: bool,
}

impl Default for Body {
    fn default() -> Self {
        Self {
            role: Role::Prop,
            shape: Shape::Box {
                half_extents: [0.5; 3],
            },
            motion: Motion::Dynamic,
            position: [0.0; 3],
            rotation: [0.0, 0.0, 0.0, 1.0],
            linear: [0.0; 3],
            angular: [0.0; 3],
            asleep: false,
            mass: None,
            density: 1000.0,
            friction: 0.7,
            restitution: 0.3,
            gravity_scale: 1.0,
            damping: [0.01, 0.0],
            max_angular_velocity: 20.0 * std::f32::consts::PI,
            continuous: false,
        }
    }
}

impl Body {
    /// The state it is added in.
    pub(crate) fn state(&self) -> State {
        let Self {
            position,
            rotation,
            linear,
            angular,
            asleep,
            ..
        } = *self;
        State {
            position,
            rotation,
            linear,
            angular,
            asleep,
        }
    }
}

/// A [`Body`] whose every field was checked: the only one a driver is given, so that none has to
/// check it again before handing it to an engine that does not.
#[derive(Clone, Debug)]
pub struct CheckedBody(Body);

impl Deref for CheckedBody {
    type Target = Body;
    fn deref(&self) -> &Body {
        &self.0
    }
}

impl CheckedBody {
    /// The same body elsewhere, moving otherwise.
    pub(crate) fn at(&self, state: State) -> Result<Self, Error> {
        let State {
            position,
            rotation,
            linear,
            angular,
            asleep,
        } = state.checked()?;
        let body = self.0.clone();
        Ok(Self(Body {
            position,
            rotation,
            linear,
            angular,
            asleep,
            ..body
        }))
    }
}

impl TryFrom<Body> for CheckedBody {
    type Error = Error;

    fn try_from(body: Body) -> Result<Self, Error> {
        if body.motion == Motion::Static && body.role.meets_static_only() {
            return Err(invalid(format!(
                "a {} body is static, and meets the static ones alone",
                body.role.name()
            )));
        }
        check_shape(&body.shape)?;
        finite("position", &body.position)?;
        finite("linear", &body.linear)?;
        finite("angular", &body.angular)?;
        finite("gravity_scale", &[body.gravity_scale])?;
        if let Some(mass) = body.mass {
            above("mass", mass)?;
        }
        above("density", body.density)?;
        above("max_angular_velocity", body.max_angular_velocity)?;
        not_below("friction", body.friction)?;
        not_below("restitution", body.restitution)?;
        not_below("linear damping", body.damping[0])?;
        not_below("angular damping", body.damping[1])?;
        Ok(Self(Body {
            rotation: unit(body.rotation)?,
            ..body
        }))
    }
}

/// The most vertices or triangles of one mesh: its command words then count in 32 bits.
const MESH_LIMIT: usize = 1 << 28;

fn check_shape(shape: &Shape) -> Result<(), Error> {
    match shape {
        Shape::Box { half_extents } => half_extents
            .iter()
            .try_for_each(|half| above("a half extent", *half)),
        Shape::Sphere { radius } => above("radius", *radius),
        Shape::Capsule {
            half_height,
            radius,
        } => {
            above("half_height", *half_height)?;
            above("radius", *radius)
        }
        Shape::Mesh { positions, indices } => {
            if positions.len() > MESH_LIMIT || indices.len() > MESH_LIMIT {
                return Err(invalid(format!(
                    "a mesh has over {MESH_LIMIT} vertices or triangles"
                )));
            }
            if indices.is_empty() {
                return Err(invalid("the mesh has no triangle".into()));
            }
            finite("the mesh positions", positions.as_flattened())?;
            match indices
                .as_flattened()
                .iter()
                .find(|index| **index as usize >= positions.len())
            {
                None => Ok(()),
                Some(index) => Err(invalid(format!(
                    "the mesh index {index} names no vertex of its {}",
                    positions.len()
                ))),
            }
        }
    }
}

pub(crate) fn invalid(why: String) -> Error {
    Error::InvalidBody(why)
}

pub(crate) fn finite(what: &str, values: &[f32]) -> Result<(), Error> {
    match values.iter().find(|value| !value.is_finite()) {
        None => Ok(()),
        Some(value) => Err(invalid(format!("{what} holds {value}, no finite number"))),
    }
}

fn above(what: &str, value: f32) -> Result<(), Error> {
    if value.is_finite() && value > 0.0 {
        return Ok(());
    }
    Err(invalid(format!("{what} is {value}, not a number above 0")))
}

fn not_below(what: &str, value: f32) -> Result<(), Error> {
    if value.is_finite() && value >= 0.0 {
        return Ok(());
    }
    Err(invalid(format!("{what} is {value}, not a number from 0")))
}

/// `rotation` at a length of 1, measured in 64 bits, where no finite quaternion overflows.
pub(crate) fn unit(rotation: [f32; 4]) -> Result<[f32; 4], Error> {
    finite("rotation", &rotation)?;
    let wide = rotation.map(f64::from);
    let length = wide.iter().map(|value| value * value).sum::<f64>().sqrt();
    if length == 0.0 {
        return Err(invalid("rotation is a quaternion of zeros".into()));
    }
    Ok(wide.map(|value| (value / length) as f32))
}
