//! Routing, refusal and fallback, on drivers that only remember: no engine runs here.

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use super::*;
use crate::{Role, Shape, State, debris, jolt::Jolt};

/// A driver that holds bodies where they are, one metre further along x a step.
struct Fake {
    name: &'static str,
    capacity: usize,
    lost: Arc<AtomicBool>,
    held: BTreeMap<BodyId, State>,
    statics: Vec<(BodyId, [f32; 3])>,
}

fn fake(name: &'static str, capacity: usize) -> Fake {
    Fake {
        name,
        capacity,
        lost: Arc::default(),
        held: BTreeMap::new(),
        statics: Vec::new(),
    }
}

impl Driver for Fake {
    fn name(&self) -> &'static str {
        self.name
    }
    fn serves(&self, _: &CheckedBody) -> Result<(), String> {
        if self.held.len() < self.capacity {
            Ok(())
        } else {
            Err("it is full".into())
        }
    }
    fn add(&mut self, id: BodyId, body: &CheckedBody) -> Result<(), String> {
        self.held.insert(id, body.state());
        Ok(())
    }
    fn remove(&mut self, id: BodyId) {
        self.held.remove(&id).expect("a body it holds");
    }
    fn step(&mut self, _: f32) -> Result<(), String> {
        for state in self.held.values_mut() {
            state.position[0] += 1.0;
        }
        Ok(())
    }
    fn pose(&self, id: BodyId) -> Option<Pose> {
        let State {
            position, rotation, ..
        } = *self.held.get(&id)?;
        Some(Pose {
            position,
            rotation,
            exact: true,
        })
    }
    fn state(&self, id: BodyId) -> Option<State> {
        self.held.get(&id).copied()
    }
    fn stopped(&self) -> Option<String> {
        self.lost
            .load(Ordering::Relaxed)
            .then(|| "the device was lost".into())
    }
    fn add_static(&mut self, id: BodyId, body: &CheckedBody) {
        self.statics.push((id, body.position));
    }
    fn remove_static(&mut self, id: BodyId) {
        self.statics.retain(|(other, _)| *other != id);
    }
}

fn world(drivers: Vec<Fake>) -> World {
    World::new(
        drivers
            .into_iter()
            .map(|one| Box::new(one) as Box<dyn Driver>)
            .collect(),
    )
}

fn fake_at(world: &World, at: usize) -> &Fake {
    let any: &dyn std::any::Any = &*world.drivers[at];
    any.downcast_ref().expect("a fake")
}

fn debris_body() -> Body {
    Body {
        role: Role::Debris,
        ..Body::default()
    }
}

#[test]
fn a_role_goes_to_the_first_ready_driver_it_prefers() {
    assert_eq!(
        route(Role::Debris, &[Jolt::NAME, debris::DRIVER]),
        Some(debris::DRIVER)
    );
    assert_eq!(route(Role::Debris, &[Jolt::NAME]), Some(Jolt::NAME));
    assert_eq!(route(Role::Prop, &[debris::DRIVER]), None);
    for role in Role::ALL {
        assert_eq!(route(role, &[]), None);
        assert_eq!(route(role, role.drivers()), Some(role.drivers()[0]));
    }
}

#[test]
fn a_full_driver_leaves_a_body_to_the_next_and_says_so_once() {
    let mut world = world(vec![fake(Jolt::NAME, 9), fake(debris::DRIVER, 1)]);
    for _ in 0..3 {
        world.add(debris_body()).unwrap();
    }
    assert_eq!(
        (fake_at(&world, 0).held.len(), fake_at(&world, 1).held.len()),
        (2, 1)
    );
    let told = Notice::Fallback {
        driver: debris::DRIVER.into(),
        reason: "it is full".into(),
        moved: vec![],
        dropped: vec![],
    };
    assert_eq!(world.take_notices(), [told]);
}

#[test]
fn a_body_no_driver_takes_is_refused_by_its_role_and_drivers() {
    let mut world = world(vec![fake(Jolt::NAME, 0)]);
    let refused = world.add(debris_body()).unwrap_err();
    assert_eq!(
        refused.to_string(),
        "no driver serves this \"debris\" body. debris-gpu: this host has no such driver. \
         jolt: it is full"
    );
    assert!(world.held.is_empty() && world.take_notices().is_empty());
}

#[test]
fn bodies_of_a_driver_that_stops_go_on_in_the_next_from_where_they_were() {
    let gpu = fake(debris::DRIVER, 9);
    let lost = gpu.lost.clone();
    // Room for one of the two.
    let mut world = world(vec![gpu, fake(Jolt::NAME, 1)]);
    let (first, second) = (
        world.add(debris_body()).unwrap(),
        world.add(debris_body()).unwrap(),
    );
    world.step(1.0).unwrap();
    lost.store(true, Ordering::Relaxed);
    world.step(1.0).unwrap();
    assert_eq!(world.pose(first).unwrap().position, [2.0, 0.0, 0.0]);
    assert_eq!(world.pose(second), None);
    assert_eq!(world.remove(second), Err(Error::UnknownBody(second)));
    let told = Notice::Fallback {
        driver: debris::DRIVER.into(),
        reason: "the device was lost".into(),
        moved: vec![first],
        dropped: vec![second],
    };
    assert_eq!(world.take_notices(), [told]);
    world.step(1.0).unwrap();
    assert!(world.take_notices().is_empty());
}

#[test]
fn every_driver_hears_of_the_static_bodies() {
    let mut world = world(vec![fake(Jolt::NAME, 9), fake(debris::DRIVER, 9)]);
    let floor = world
        .add(Body {
            motion: Motion::Static,
            ..Body::default()
        })
        .unwrap();
    assert_eq!(fake_at(&world, 1).statics, [(floor, [0.0; 3])]);
    // The fake moves nothing: a driver without the act refuses it, and no one hears of a move.
    assert!(matches!(
        world.teleport(floor, [1.0; 3], None),
        Err(Error::Refused { .. })
    ));
    assert_eq!(fake_at(&world, 1).statics, [(floor, [0.0; 3])]);
    world.remove(floor).unwrap();
    assert!(fake_at(&world, 1).statics.is_empty());
}

#[test]
fn a_body_that_makes_no_sense_is_refused_before_any_driver() {
    let mut world = world(vec![fake(Jolt::NAME, 9)]);
    let mesh = |index| Shape::Mesh {
        positions: vec![[0.0; 3], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]].into(),
        indices: vec![[0, 1, index]].into(),
    };
    for body in [
        Body {
            position: [f32::NAN, 0.0, 0.0],
            ..Body::default()
        },
        Body {
            rotation: [0.0; 4],
            ..Body::default()
        },
        Body {
            mass: Some(0.0),
            ..Body::default()
        },
        Body {
            shape: Shape::Sphere { radius: -1.0 },
            ..Body::default()
        },
        Body {
            shape: mesh(3),
            motion: Motion::Static,
            ..Body::default()
        },
        Body {
            motion: Motion::Static,
            ..debris_body()
        },
    ] {
        assert!(matches!(world.add(body), Err(Error::InvalidBody(_))));
    }
    assert!(world.held.is_empty());
    world
        .add(Body {
            shape: mesh(2),
            motion: Motion::Static,
            ..Body::default()
        })
        .unwrap();
    assert!(world.step(0.0).is_err() && world.step(f32::NAN).is_err());
}

#[test]
fn debris_and_static_bodies_take_no_push() {
    let mut world = world(vec![fake(Jolt::NAME, 9)]);
    let floor = world
        .add(Body {
            motion: Motion::Static,
            ..Body::default()
        })
        .unwrap();
    let debris = world.add(debris_body()).unwrap();
    for id in [floor, debris] {
        assert!(matches!(
            world.impulse(id, [1.0; 3], None),
            Err(Error::Refused { .. })
        ));
        assert!(matches!(
            world.set_velocity(id, [1.0; 3], None),
            Err(Error::Refused { .. })
        ));
    }
    assert!(matches!(
        world.teleport(debris, [1.0; 3], None),
        Err(Error::Refused { .. })
    ));
}
