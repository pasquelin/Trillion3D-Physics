//! Jolt as the router sees it: a driver of the roles `prop` and `debris`.

use super::Jolt;
use crate::{BodyId, CheckedBody, Driver, Motion, Pose, Role, Shape, State};

impl Driver for Jolt {
    fn name(&self) -> &'static str {
        Self::NAME
    }

    fn serves(&self, body: &CheckedBody) -> Result<(), String> {
        if !matches!(body.role, Role::Prop | Role::Debris) {
            return Err(format!(
                "this crate has no page for the role \"{}\" yet, only raw command words",
                body.role.name()
            ));
        }
        if body.motion == Motion::Dynamic && matches!(body.shape, Shape::Mesh { .. }) {
            return Err("a mesh is never dynamic".into());
        }
        if body.motion != Motion::Static && matches!(body.shape, Shape::HeightField { .. }) {
            return Err("a height field is static alone".into());
        }
        if self.words.out_of_filters() {
            return Err("it has no room for one filter more".into());
        }
        if self.slots.held() == self.budget.bodies as usize {
            return Err(format!("its {} places are taken", self.budget.bodies));
        }
        Ok(())
    }

    fn add(&mut self, id: BodyId, body: &CheckedBody) -> Result<(), String> {
        // The world asked already; a host that calls the driver itself may not have.
        self.serves(body)?;
        if self.slots.slot(id).is_some() {
            return Err(format!("it holds a body {id} already"));
        }
        self.run_many()?;
        let engine = self.slots.take(id, body);
        self.words.add(engine, body);
        if body.motion == Motion::Dynamic && !body.asleep {
            self.set_velocity(id, body.linear, Some(body.angular))?;
        }
        let lack = match body.shape {
            Shape::Hull { .. } => "it has no volume",
            Shape::Mesh { .. } | Shape::HeightField { .. } => "no triangle of it has an area",
            _ => return Ok(()),
        };
        // At once, so that the `add` of a shape Jolt refuses is what fails.
        let refusal = match self.run(None) {
            Ok(refused) => {
                for other in refused.iter().filter(|other| **other != id) {
                    self.warn_refused(*other);
                }
                if !refused.contains(&id) {
                    return Ok(());
                }
                format!("it refused the {}: {lack}", body.shape.name())
            }
            Err(reason) => reason,
        };
        self.remove(id);
        Err(refusal)
    }

    fn remove(&mut self, id: BodyId) {
        if let Some(slot) = self.slots.release(id) {
            self.words.remove(slot);
            self.sent.remove(&id);
            self.joints.forget(id);
        }
    }

    fn step(&mut self, seconds: f32) -> Result<(), String> {
        self.strangers.clear();
        self.stranger_at.clear();
        for (id, (position, rotation)) in &self.sent {
            if let Some(slot) = self.slots.slot(*id) {
                self.words.move_kinematic(slot, *position, *rotation);
            }
        }
        // A step that fails keeps the moves, for the next one.
        self.flush(Some(seconds))?;
        // Jolt writes no place for a kinematic body: it is where it was sent.
        for (id, (position, rotation)) in std::mem::take(&mut self.sent) {
            self.slots.place(id, position, rotation);
        }
        self.contacts = std::mem::take(&mut self.newer);
        Ok(())
    }

    fn pose(&self, id: BodyId) -> Option<Pose> {
        let State {
            position, rotation, ..
        } = *self.slots.state(id)?;
        Some(Pose {
            position,
            rotation,
            exact: true,
        })
    }

    fn state(&self, id: BodyId) -> Option<State> {
        self.slots.state(id).copied()
    }

    fn take_warnings(&mut self) -> Vec<String> {
        std::mem::take(&mut self.warnings)
    }

    fn set_velocity(
        &mut self,
        id: BodyId,
        linear: [f32; 3],
        angular: Option<[f32; 3]>,
    ) -> Result<(), String> {
        let slot = self.slot(id)?;
        self.words.velocity(slot, linear);
        if let Some(angular) = angular {
            self.words.angular_velocity(slot, angular);
        }
        if let Some(state) = self.slots.state_mut(id) {
            state.linear = linear;
            state.angular = angular.unwrap_or(state.angular);
        }
        self.run_many()
    }

    fn impulse(
        &mut self,
        id: BodyId,
        impulse: [f32; 3],
        point: Option<[f32; 3]>,
    ) -> Result<(), String> {
        let slot = self.slot(id)?;
        match point {
            Some(point) => self.words.impulse_at(slot, impulse, point),
            None => self.words.impulse(slot, impulse),
        }
        self.run_many()
    }

    fn move_to(
        &mut self,
        id: BodyId,
        position: [f32; 3],
        rotation: [f32; 4],
    ) -> Result<(), String> {
        self.slot(id)?;
        // The world asked already; Jolt would write through no motion for a static body.
        if self.slots.motion(id) != Some(Motion::Kinematic) {
            return Err(format!("the body {id} is not kinematic"));
        }
        self.sent.insert(id, (position, rotation));
        Ok(())
    }

    fn teleport(
        &mut self,
        id: BodyId,
        position: [f32; 3],
        rotation: [f32; 4],
    ) -> Result<(), String> {
        let slot = self.slot(id)?;
        self.sent.remove(&id);
        self.words.teleport(slot, position, rotation);
        self.slots.place(id, position, rotation);
        self.run_many()
    }
}
