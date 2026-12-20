//! What a game does to a body once added: a speed, an impulse, a new place.

use super::{Entry, World};
use crate::{
    BodyId, Driver, Error, Motion, State,
    check::{finite, refused_by, unit},
};

impl World {
    pub fn set_velocity(
        &mut self,
        id: BodyId,
        linear: [f32; 3],
        angular: Option<[f32; 3]>,
    ) -> Result<(), Error> {
        finite("linear", &linear).map_err(refused_by("set_velocity"))?;
        finite("angular", &angular.unwrap_or_default()).map_err(refused_by("set_velocity"))?;
        self.act(id, "set_velocity", Some(Motion::Dynamic), |driver| {
            driver.set_velocity(id, linear, angular)
        })
    }

    pub fn impulse(
        &mut self,
        id: BodyId,
        impulse: [f32; 3],
        point: Option<[f32; 3]>,
    ) -> Result<(), Error> {
        finite("impulse", &impulse).map_err(refused_by("impulse"))?;
        finite("point", &point.unwrap_or_default()).map_err(refused_by("impulse"))?;
        self.act(id, "impulse", Some(Motion::Dynamic), |driver| {
            driver.impulse(id, impulse, point)
        })
    }

    pub fn move_to(
        &mut self,
        id: BodyId,
        position: [f32; 3],
        rotation: Option<[f32; 4]>,
    ) -> Result<(), Error> {
        let rotation = self.turn_at(id, "move_to", &position, rotation)?;
        self.act(id, "move_to", Some(Motion::Kinematic), |driver| {
            driver.move_to(id, position, rotation)
        })
    }

    pub fn teleport(
        &mut self,
        id: BodyId,
        position: [f32; 3],
        rotation: Option<[f32; 4]>,
    ) -> Result<(), Error> {
        let rotation = self.turn_at(id, "teleport", &position, rotation)?;
        self.act(id, "teleport", None, |driver| {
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
            if entry.body.stops_debris() {
                driver.add_static(id, &entry.body);
            }
        }
        Ok(())
    }

    /// Checks a place asked for a body by `act`; answers its rotation, the body's own for none.
    fn turn_at(
        &self,
        id: BodyId,
        act: &'static str,
        position: &[f32; 3],
        rotation: Option<[f32; 4]>,
    ) -> Result<[f32; 4], Error> {
        finite("position", position).map_err(refused_by(act))?;
        match rotation {
            Some(rotation) => unit("rotation", rotation).map_err(refused_by(act)),
            None => Ok(self.pose(id).ok_or(Error::UnknownBody(id))?.rotation),
        }
    }

    /// Does `act` on the driver of body `id`. It is refused to a body that meets the static ones
    /// alone, on every driver alike: a game written on a host without a GPU runs the same on one
    /// with it. `needs` is the one motion that can do it, none where each can.
    fn act(
        &mut self,
        id: BodyId,
        act: &'static str,
        needs: Option<Motion>,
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
        if needs.is_some_and(|needs| needs != body.motion) {
            let lack = match needs {
                Some(Motion::Kinematic) => "is not kinematic",
                _ => "takes no speed",
            };
            return refused(format!("a {} body {lack}", body.motion.name()));
        }
        run(&mut *self.drivers[*driver]).or_else(refused)
    }
}
