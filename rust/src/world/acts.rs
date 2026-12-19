//! What a game does to a body once added: a speed, an impulse, a new place.

use super::{Entry, World};
use crate::{
    BodyId, Driver, Error, Motion, State,
    body::{finite, unit},
};

impl World {
    pub fn set_velocity(
        &mut self,
        id: BodyId,
        linear: [f32; 3],
        angular: Option<[f32; 3]>,
    ) -> Result<(), Error> {
        finite("linear", &linear)?;
        finite("angular", &angular.unwrap_or_default())?;
        self.act(id, "set_velocity", Motion::Dynamic, |driver| {
            driver.set_velocity(id, linear, angular)
        })
    }

    pub fn impulse(
        &mut self,
        id: BodyId,
        impulse: [f32; 3],
        point: Option<[f32; 3]>,
    ) -> Result<(), Error> {
        finite("impulse", &impulse)?;
        finite("point", &point.unwrap_or_default())?;
        self.act(id, "impulse", Motion::Dynamic, |driver| {
            driver.impulse(id, impulse, point)
        })
    }

    pub fn teleport(
        &mut self,
        id: BodyId,
        position: [f32; 3],
        rotation: Option<[f32; 4]>,
    ) -> Result<(), Error> {
        finite("position", &position)?;
        let rotation = match rotation {
            Some(rotation) => unit(rotation)?,
            None => self.pose(id).ok_or(Error::UnknownBody(id))?.rotation,
        };
        self.act(id, "teleport", Motion::Static, |driver| {
            driver.teleport(id, position, rotation)
        })?;
        let Some(entry) = self
            .held
            .get_mut(&id)
            .filter(|e| e.body.motion == Motion::Static)
        else {
            return Ok(());
        };
        // Its driver moved it; the others, told where it stood, are told where it stands.
        entry.body = entry.body.at(State {
            position,
            rotation,
            ..entry.body.state()
        })?;
        for driver in &mut self.drivers {
            driver.remove_static(id);
            driver.add_static(id, &entry.body);
        }
        Ok(())
    }

    /// Does `act` on the driver of body `id`. It is refused to a body that meets the static ones
    /// alone, on every driver alike: a game written on a host without a GPU runs the same on one
    /// with it. `least` Dynamic refuses a static body too, which takes no speed.
    fn act(
        &mut self,
        id: BodyId,
        act: &'static str,
        least: Motion,
        run: impl FnOnce(&mut dyn Driver) -> Result<(), String>,
    ) -> Result<(), Error> {
        let Entry { body, driver } = self.held.get(&id).ok_or(Error::UnknownBody(id))?;
        let refused = |reason| Err(Error::Refused { act, reason });
        if body.role.meets_static_only() {
            return refused(format!(
                "a {} body moves by itself once added",
                body.role.name()
            ));
        }
        if least == Motion::Dynamic && body.motion == Motion::Static {
            return refused("a static body takes no speed".into());
        }
        run(&mut *self.drivers[*driver]).or_else(refused)
    }
}
