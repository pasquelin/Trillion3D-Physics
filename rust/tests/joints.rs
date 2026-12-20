//! Joints on the real Jolt.

use std::f32::consts::FRAC_1_SQRT_2;

use trillion3d_physics::{
    Body, BodyId, Drive, Error, Joint, JointKind, Motion, Motor, Physics, Role, STEP, Shape,
};

mod support;
use support::{all_near, boxed, near, place, run, world};

const TURN: [f32; 4] = [0.0, FRAC_1_SQRT_2, 0.0, FRAC_1_SQRT_2];

/// A turned post at `x` and a bar of 40 kg beside it, not touching.
fn pair(physics: &mut Physics, x: f32, gravity_scale: f32) -> (BodyId, BodyId) {
    let part = |at, half_extents, motion| Body {
        shape: Shape::Box { half_extents },
        rotation: TURN,
        motion,
        gravity_scale,
        damping: [0.0; 2],
        ..boxed(at, 0.0)
    };
    let post = part(x, [0.2, 1.0, 0.2], Motion::Static);
    let bar = part(x + 1.0, [0.5, 0.1, 0.1], Motion::Dynamic);
    (physics.add(post).unwrap(), physics.add(bar).unwrap())
}

fn joint(kind: JointKind, a: BodyId, b: BodyId, x: f32) -> Joint {
    Joint {
        kind,
        a,
        b: Some(b),
        point: [x, 0.0, 0.0],
        collide: false,
    }
}

fn drive(drive: Drive, max_force: Option<f32>) -> Option<Motor> {
    Some(Motor { drive, max_force })
}

#[test]
fn a_fixed_joint_holds_until_it_is_removed_and_goes_with_its_body() {
    let physics = &mut *world();
    let (post, bar) = pair(physics, 0.0, 1.0);
    let held = joint(JointKind::Fixed, bar, post, 0.5);
    let first = physics.add_joint(&held).unwrap();
    run(physics, 1.0);
    assert!(all_near(place(physics, bar), [1.0, 0.0, 0.0]));
    physics.remove_joint(first).unwrap();
    assert_eq!(physics.remove_joint(first), Err(Error::UnknownJoint(first)));
    run(physics, 1.0);
    assert!(place(physics, bar)[1] < -3.0);
    let second = physics.add_joint(&held).unwrap();
    assert_ne!(first, second);
    physics.remove(bar).unwrap();
    assert_eq!(
        physics.set_motor(second, None),
        Err(Error::UnknownJoint(second))
    );
    run(physics, STEP);
}

#[test]
fn a_point_joint_to_the_world_lets_a_body_swing() {
    let physics = &mut *world();
    let ball = physics.add(boxed(102.0, 5.0)).unwrap();
    physics
        .add_joint(&Joint {
            kind: JointKind::Point,
            a: ball,
            b: None,
            point: [100.0, 5.0, 0.0],
            collide: false,
        })
        .unwrap();
    run(physics, 0.75);
    let [x, y, _] = place(physics, ball);
    assert!(near((x - 100.0).hypot(y - 5.0), 2.0) && y < 4.0);
}

#[test]
fn a_hinge_turns_within_its_limits_and_by_its_motor() {
    let physics = &mut *world();
    let hinge = |limits, motor| JointKind::Hinge {
        axis: [0.0, 0.0, 2.0],
        limits,
        motor,
    };
    let (post, bar) = pair(physics, 200.0, 1.0);
    let limited = hinge(Some([-0.5, 0.2]), None);
    physics
        .add_joint(&joint(limited, bar, post, 200.0))
        .unwrap();
    run(physics, 4.0);
    // Its weight turns it down from x, until it has turned half a radian.
    // Jolt lets it sleep a little past that.
    let [x, y, z] = place(physics, bar);
    assert!((y.atan2(x - 200.0) + 0.5).abs() < 0.04 && near(z, 0.0));

    // About its own middle: further from its hinge, a body swings about the angle it is driven to.
    let body = Body {
        rotation: [0.0, 0.0, 0.0, 1.0],
        gravity_scale: 0.0,
        ..boxed(220.0, 0.0)
    };
    let wheel = physics.add(body).unwrap();
    let driven = Joint {
        b: None,
        ..joint(
            hinge(None, drive(Drive::Velocity(1.0), None)),
            wheel,
            post,
            220.0,
        )
    };
    let id = physics.add_joint(&driven).unwrap();
    let angle = |physics: &Physics| {
        let [.., z, w] = physics.pose(wheel).unwrap().rotation;
        2.0 * z.atan2(w)
    };
    run(physics, 1.0);
    assert!((angle(physics) - 1.0).abs() < 0.05);
    physics
        .set_motor(id, drive(Drive::Position(-0.5), None))
        .unwrap();
    run(physics, 4.0);
    assert!(near(angle(physics), -0.5));
}

#[test]
fn a_slider_slides_along_its_axis_to_its_limit_by_a_bounded_motor() {
    let physics = &mut *world();
    let (post, bar) = pair(physics, 300.0, 0.0);
    let slider = JointKind::Slider {
        axis: [1.0, 0.0, 0.0],
        limits: Some([0.0, 2.0]),
        motor: drive(Drive::Velocity(1.0), None),
    };
    let id = physics.add_joint(&joint(slider, bar, post, 300.0)).unwrap();
    run(physics, 1.0);
    assert!((place(physics, bar)[0] - 302.0).abs() < 0.05);
    run(physics, 2.0);
    assert!(all_near(place(physics, bar), [303.0, 0.0, 0.0]));
    // 20 N on 40 kg for a second: a quarter of a metre.
    physics
        .set_motor(id, drive(Drive::Velocity(-10.0), Some(20.0)))
        .unwrap();
    run(physics, 1.0);
    assert!(near(place(physics, bar)[0], 302.75));
}

#[test]
fn jointed_bodies_pass_through_each_other_unless_told_to_collide() {
    let physics = &mut *world();
    for (x, collide, wanted) in [(400.0, false, 1.0), (410.0, true, 1.2)] {
        let [one, two] = [x, x + 1.0].map(|x| {
            let ball = Body {
                shape: Shape::Sphere { radius: 0.6 },
                gravity_scale: 0.0,
                ..boxed(x, 0.0)
            };
            physics.add(ball).unwrap()
        });
        let slider = JointKind::Slider {
            axis: [1.0, 0.0, 0.0],
            limits: None,
            motor: None,
        };
        physics
            .add_joint(&Joint {
                collide,
                ..joint(slider, two, one, x)
            })
            .unwrap();
        run(physics, 1.0);
        let apart = place(physics, two)[0] - place(physics, one)[0];
        assert!((apart - wanted).abs() < 0.03, "{apart}");
    }
}

#[test]
fn a_joint_that_makes_no_sense_is_refused() {
    let physics = &mut *world();
    let (post, bar) = pair(physics, 500.0, 1.0);
    let debris = physics
        .add(Body {
            role: Role::Debris,
            ..boxed(500.0, 9.0)
        })
        .unwrap();
    let hinge = |axis, limits, drive: Option<Motor>| JointKind::Hinge {
        axis,
        limits,
        motor: drive,
    };
    let up = [0.0, 1.0, 0.0];
    let with = |kind| joint(kind, bar, post, 500.0);
    for refused in [
        joint(JointKind::Fixed, bar, bar, 500.0),
        joint(JointKind::Fixed, debris, post, 500.0),
        Joint {
            b: None,
            ..joint(JointKind::Fixed, post, bar, 500.0)
        },
        with(hinge([0.0; 3], None, None)),
        with(hinge(up, Some([0.1, 1.0]), None)),
        with(hinge(up, Some([-4.0, 0.0]), None)),
        with(hinge(up, None, drive(Drive::Velocity(f32::NAN), None))),
        with(hinge(up, None, drive(Drive::Position(4.0), None))),
        with(hinge(up, None, drive(Drive::Velocity(1.0), Some(0.0)))),
    ] {
        let answer = physics.add_joint(&refused);
        assert!(matches!(answer, Err(Error::Refused { .. })), "{answer:?}");
    }
    let fixed = physics.add_joint(&with(JointKind::Fixed)).unwrap();
    assert!(matches!(
        physics.set_motor(fixed, None),
        Err(Error::Refused { .. })
    ));
    run(physics, STEP);
}
