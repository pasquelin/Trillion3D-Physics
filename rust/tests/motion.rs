//! Kinematic bodies, and what a body's motion refuses.

use std::f32::consts::FRAC_1_SQRT_2;

use trillion3d_physics::{
    Body, Channels, Driver, Error, Motion, QueryOptions, Role, STEP, Shape, jolt::Jolt,
};

mod support;
use support::{all_near, boxed, floor, height, near, place, run, world};

const ANY: QueryOptions = QueryOptions {
    channels: Channels::ALL,
    ignore: None,
};

fn kinematic(position: [f32; 3], half_extents: [f32; 3]) -> Body {
    Body {
        motion: Motion::Kinematic,
        shape: Shape::Box { half_extents },
        position,
        ..Body::default()
    }
}

#[test]
fn a_kinematic_body_reaches_its_target_in_one_step_and_stays_there() {
    let physics = &mut *world();
    let platform = physics.add(kinematic([0.0; 3], [1.0, 0.5, 2.0])).unwrap();
    run(physics, 0.5);
    assert_eq!(place(physics, platform), [0.0; 3]);
    let turn = [0.0, FRAC_1_SQRT_2, 0.0, FRAC_1_SQRT_2];
    physics
        .move_to(platform, [0.0, 0.0, 3.0], Some(turn))
        .unwrap();
    assert_eq!(place(physics, platform), [0.0; 3]);
    for seconds in [STEP, 0.2] {
        run(physics, seconds);
        assert!(all_near(place(physics, platform), [0.0, 0.0, 3.0]));
        // Where Jolt has it too: turned, its long side is along x.
        let down = [0.0, -10.0, 0.0];
        let hit = physics.cast_ray([1.8, 5.0, 3.0], down, &ANY).unwrap();
        assert!(near(hit.unwrap().point[1], 0.5));
        assert_eq!(physics.cast_ray([0.0, 5.0, 4.5], down, &ANY), Ok(None));
    }
}

#[test]
fn a_kinematic_body_carries_and_a_teleport_ends_its_move() {
    let physics = &mut *world();
    let lift = physics
        .add(kinematic([100.0, 0.0, 0.0], [1.0, 0.5, 1.0]))
        .unwrap();
    let load = physics.add(boxed(100.0, 1.0)).unwrap();
    for k in 1..=60 {
        let up = k as f32 / 60.0;
        physics.move_to(lift, [100.0, up, 0.0], None).unwrap();
        physics.step(STEP).unwrap();
    }
    assert!((height(physics, load) - 2.0).abs() < 0.05);
    physics.move_to(lift, [100.0, 50.0, 0.0], None).unwrap();
    physics.teleport(lift, [110.0, 3.0, 0.0], None).unwrap();
    run(physics, 0.1);
    assert_eq!(place(physics, lift), [110.0, 3.0, 0.0]);
    let hit = physics.cast_ray([110.0, 60.0, 0.0], [0.0, -60.0, 0.0], &ANY);
    assert!(near(hit.unwrap().unwrap().point[1], 3.5));
    physics.move_to(lift, [0.0, 50.0, 0.0], None).unwrap();
    physics.remove(lift).unwrap();
    run(physics, 0.1);
}

#[test]
fn a_body_takes_only_the_moves_its_motion_has() {
    let physics = &mut *world();
    let ground = floor(physics, 200.0);
    let platform = physics.add(kinematic([200.0, 5.0, 0.0], [1.0; 3])).unwrap();
    let cube = physics.add(boxed(200.0, 9.0)).unwrap();
    let debris = physics
        .add(Body {
            role: Role::Debris,
            ..boxed(200.0, 9.0)
        })
        .unwrap();
    let because = |act, reason: &str| {
        let reason = reason.to_owned();
        Err(Error::Refused { act, reason })
    };
    for (id, speed, sent) in [
        (
            ground,
            "a static body takes no speed",
            "a static body is not kinematic",
        ),
        (platform, "a kinematic body takes no speed", ""),
        (cube, "", "a dynamic body is not kinematic"),
    ] {
        let wanted = |act, reason: &str| {
            if reason.is_empty() {
                Ok(())
            } else {
                because(act, reason)
            }
        };
        let up = [0.0, 1.0, 0.0];
        assert_eq!(
            physics.set_velocity(id, up, None),
            wanted("set_velocity", speed)
        );
        assert_eq!(physics.impulse(id, up, None), wanted("impulse", speed));
        assert_eq!(
            physics.move_to(id, [200.0, 5.0, 0.0], None),
            wanted("move_to", sent)
        );
    }
    for refused in [
        physics.move_to(debris, [0.0; 3], None),
        physics.move_to(platform, [f32::NAN; 3], None),
        physics.teleport(platform, [0.0; 3], Some([0.0; 4])),
        physics.set_velocity(cube, [f32::INFINITY; 3], None),
    ] {
        assert!(matches!(refused, Err(Error::Refused { .. })), "{refused:?}");
    }
}

#[test]
fn the_driver_itself_moves_no_body_that_is_not_kinematic() {
    let physics = &mut *world();
    let ground = floor(physics, 800.0);
    let jolt = physics.driver_mut::<Jolt>().unwrap();
    assert!(Driver::move_to(jolt, ground, [800.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]).is_err());
    physics.step(STEP).unwrap();
}

#[test]
fn a_move_outlives_a_failed_step_and_ends_with_its_body() {
    let physics = &mut *world();
    let [kept, removed] = [600.0, 610.0].map(|x| {
        let body = kinematic([x, 0.0, 0.0], [1.0; 3]);
        physics.add(body).unwrap()
    });
    physics.move_to(kept, [600.0, 2.0, 0.0], None).unwrap();
    physics.move_to(removed, [610.0, 2.0, 0.0], None).unwrap();
    physics.remove(removed).unwrap();
    // SAFETY: one word, which names no command: the library stops there.
    unsafe { physics.driver_mut::<Jolt>().unwrap().write(&[u32::MAX]) };
    let failed = physics.step(STEP);
    assert!(matches!(failed, Err(Error::Driver { .. })), "{failed:?}");
    assert!(all_near(place(physics, kept), [600.0, 0.0, 0.0]));
    physics.step(STEP).unwrap();
    assert!(all_near(place(physics, kept), [600.0, 2.0, 0.0]));
    let hit = physics.cast_ray([600.0, 9.0, 0.0], [0.0, -9.0, 0.0], &ANY);
    assert!(near(hit.unwrap().unwrap().point[1], 3.0));
}
