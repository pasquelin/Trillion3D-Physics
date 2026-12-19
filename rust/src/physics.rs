use std::any::Any;

use crate::{
    Body, BodyId, Driver, Error, GRAVITY, Notice, Pose, Role,
    body::finite,
    jolt::{Budget, Jolt},
    world::World,
};

/// How a [`Physics`] starts.
pub struct Config {
    /// m/s².
    pub gravity: [f32; 3],
    /// What the built-in Jolt driver may hold, and the threads it steps on.
    pub jolt: Budget,
    /// The host's own drivers, beside Jolt: each under a name a role of `core/roles.json` prefers,
    /// as [`debris::DRIVER`](crate::debris::DRIVER).
    pub drivers: Vec<Box<dyn Driver>>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            gravity: GRAVITY,
            jolt: Budget::default(),
            drivers: Vec::new(),
        }
    }
}

/// A world of bodies, each run by the driver its role routes it to.
pub struct Physics {
    world: World,
}

impl Physics {
    /// Opens the process's one world.
    pub fn new(config: Config) -> Result<Self, Error> {
        let Config {
            gravity,
            jolt,
            mut drivers,
        } = config;
        finite("gravity", &gravity)
            .map_err(|_| Error::InvalidConfig("gravity is not three finite numbers".into()))?;
        for (at, driver) in drivers.iter().enumerate() {
            let name = driver.name();
            let problem = if name == Jolt::NAME {
                "is this crate's own"
            } else if drivers[..at].iter().any(|other| other.name() == name) {
                "is given twice"
            } else if !Role::ALL.iter().any(|role| role.drivers().contains(&name)) {
                "is one no role prefers"
            } else {
                continue;
            };
            return Err(Error::InvalidConfig(format!(
                "the driver name \"{name}\" {problem}"
            )));
        }
        drivers.push(Box::new(Jolt::open(jolt, gravity)?));
        Ok(Self {
            world: World::new(drivers),
        })
    }

    /// Adds a body to the driver its role prefers among those that take it.
    pub fn add(&mut self, body: Body) -> Result<BodyId, Error> {
        self.world.add(body)
    }

    /// Removes a body for good; what rested on it is woken.
    pub fn remove(&mut self, id: BodyId) -> Result<(), Error> {
        self.world.remove(id)
    }

    /// One fixed step of every driver; [`STEP`](crate::STEP) is the usual one.
    pub fn step(&mut self, seconds: f32) -> Result<(), Error> {
        self.world.step(seconds)
    }

    /// Where a body is, as its driver can tell it now; none for an id no body has.
    pub fn pose(&self, id: BodyId) -> Option<Pose> {
        self.world.pose(id)
    }

    /// Sets a dynamic body's speed, m/s, and its spin, rad/s, where one is given.
    pub fn set_velocity(
        &mut self,
        id: BodyId,
        linear: [f32; 3],
        angular: Option<[f32; 3]>,
    ) -> Result<(), Error> {
        self.world.set_velocity(id, linear, angular)
    }

    /// Adds an impulse, N·s, at a dynamic body's centre of mass, or at a `point` of the world.
    pub fn impulse(
        &mut self,
        id: BodyId,
        impulse: [f32; 3],
        point: Option<[f32; 3]>,
    ) -> Result<(), Error> {
        self.world.impulse(id, impulse, point)
    }

    /// Puts a body elsewhere at once, its speed kept; no `rotation` keeps its turn.
    pub fn teleport(
        &mut self,
        id: BodyId,
        position: [f32; 3],
        rotation: Option<[f32; 4]>,
    ) -> Result<(), Error> {
        self.world.teleport(id, position, rotation)
    }

    /// What happened since the last call that no result told: see [`Notice`].
    pub fn take_notices(&mut self) -> Vec<Notice> {
        self.world.take_notices()
    }

    /// The driver of type `D`, for what is its alone: `physics.driver_mut::<Jolt>()` writes raw
    /// command words; a GPU debris driver gives the buffer its debris are drawn from.
    pub fn driver<D: Driver>(&self) -> Option<&D> {
        self.world.drivers().iter().find_map(|driver| {
            let any: &dyn Any = &**driver;
            any.downcast_ref()
        })
    }

    /// As [`driver`](Self::driver), to change it.
    pub fn driver_mut<D: Driver>(&mut self) -> Option<&mut D> {
        self.world.drivers_mut().iter_mut().find_map(|driver| {
            let any: &mut dyn Any = &mut **driver;
            any.downcast_mut()
        })
    }
}
