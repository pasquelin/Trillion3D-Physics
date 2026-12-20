//! A body as the game writes it, and as the drivers read it: every field checked.

use std::ops::Deref;

use crate::{
    Error, Filter, Role, Shape, channel,
    check::{above, finite, invalid, not_below, unit},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Motion {
    /// It never moves.
    Static,
    /// It goes where [`move_to`](crate::Physics::move_to) sends it, and nothing stops it.
    Kinematic,
    /// It moves by forces.
    #[default]
    Dynamic,
}

impl Motion {
    pub fn name(self) -> &'static str {
        match self {
            Self::Static => "static",
            Self::Kinematic => "kinematic",
            Self::Dynamic => "dynamic",
        }
    }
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
            rotation: unit("rotation", self.rotation)?,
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
    /// Its contacts are told after each step, with any body
    /// ([`contacts`](crate::Physics::contacts)).
    pub contacts: bool,
    /// It stops nothing and nothing stops it: it tells, as contacts, what it overlaps.
    pub sensor: bool,
    /// What it stops and what it senses; none, every body stops every other.
    pub filter: Option<Filter>,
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
            contacts: false,
            sensor: false,
            filter: None,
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

    /// Its filter, the usual one where the game gave none.
    pub fn filter(&self) -> Filter {
        let usual = match self.motion {
            _ if self.sensor => channel::SENSOR,
            Motion::Static => channel::STATIC,
            Motion::Kinematic | Motion::Dynamic => channel::MOVING,
        };
        let filter = self.0.filter.unwrap_or(Filter::on(usual));
        Filter {
            stops: filter.stops.without(filter.senses),
            ..filter
        }
    }

    /// Whether it asks for its contacts: a sensor does.
    pub fn tells_contacts(&self) -> bool {
        self.contacts || self.sensor
    }

    /// Whether it is static and debris stop on it: on every driver alike.
    pub(crate) fn stops_debris(&self) -> bool {
        let Filter { channel, stops, .. } = self.filter();
        self.motion == Motion::Static
            && !self.sensor
            && channel == channel::STATIC
            && stops.contains(channel::MOVING)
    }
}

/// What the role and the motion of a body rule out among its options.
fn refuse_misfits(body: &Body) -> Result<(), Error> {
    let (role, motion) = (body.role.name(), body.motion.name());
    if body.motion != Motion::Dynamic && (body.linear != [0.0; 3] || body.angular != [0.0; 3]) {
        return Err(invalid(format!("a {motion} body takes no speed")));
    }
    if let Some(filter) = body.filter {
        filter.check()?;
        if body.motion != Motion::Static && filter.channel == channel::STATIC {
            return Err(invalid(format!(
                "channel {} is the static bodies', and this one moves",
                channel::STATIC
            )));
        }
    }
    if !body.role.meets_static_only() {
        return Ok(());
    }
    if body.motion != Motion::Dynamic {
        return Err(invalid(format!(
            "a {role} body is {motion}: it moves by itself, and meets static ones alone"
        )));
    }
    if body.sensor || body.filter.is_some() {
        return Err(invalid(format!(
            "a {role} body takes no sensor and no filter: its role says what it meets"
        )));
    }
    Ok(())
}

impl TryFrom<Body> for CheckedBody {
    type Error = Error;

    fn try_from(body: Body) -> Result<Self, Error> {
        finite("position", &body.position)?;
        finite("linear", &body.linear)?;
        finite("angular", &body.angular)?;
        refuse_misfits(&body)?;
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
            rotation: unit("rotation", body.rotation)?,
            shape: body.shape.checked()?,
            ..body
        }))
    }
}
