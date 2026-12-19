//! Rigid bodies in the real Jolt. The process has one world, so the tests share it, each on ground
//! of its own, far from the others'; one at a time, as `cargo test` runs them on several threads.

use std::sync::{LazyLock, Mutex, MutexGuard};

use trillion3d_physics::{
    Body, BodyId, Config, Error, Motion, Notice, Physics, Role, STEP, Shape, debris,
    jolt::{Jolt, layout},
};

static WORLD: LazyLock<Mutex<Physics>> =
    LazyLock::new(|| Mutex::new(Physics::new(Config::default()).expect("the first world")));

/// The shared world, whatever became of a test that held it.
fn world() -> MutexGuard<'static, Physics> {
    WORLD.lock().unwrap_or_else(|failed| failed.into_inner())
}

/// Still ground about `x`, its top at a height of 0.
fn floor(physics: &mut Physics, x: f32) -> BodyId {
    let shape = Shape::Box {
        half_extents: [10.0, 0.5, 10.0],
    };
    let position = [x, -0.5, 0.0];
    physics
        .add(Body {
            shape,
            position,
            motion: Motion::Static,
            ..Body::default()
        })
        .unwrap()
}

/// A box of one metre, its centre at `height` above the ground.
fn boxed(x: f32, height: f32) -> Body {
    Body {
        position: [x, height, 0.0],
        ..Body::default()
    }
}

fn run(physics: &mut Physics, seconds: f32) {
    for _ in 0..(seconds / STEP).round() as u32 {
        physics.step(STEP).unwrap();
    }
}

fn height(physics: &Physics, id: BodyId) -> f32 {
    physics.pose(id).unwrap().position[1]
}

/// Whether `value` is `wanted` to two centimetres: a contact lets bodies sink half a centimetre.
fn near(value: f32, wanted: f32) -> bool {
    (value - wanted).abs() < 0.02
}

#[test]
fn bodies_of_each_shape_fall_and_rest_on_a_floor() {
    let physics = &mut *world();
    floor(physics, 0.0);
    let cube = physics.add(boxed(-4.0, 3.0)).unwrap();
    let ball = Body {
        shape: Shape::Sphere { radius: 0.25 },
        ..boxed(0.0, 1.0)
    };
    let ball = physics.add(ball).unwrap();
    // Lying on its side: upright, it would stand on a point.
    let capsule = physics
        .add(Body {
            shape: Shape::Capsule {
                half_height: 0.5,
                radius: 0.25,
            },
            rotation: [0.0, 0.0, 1.0, 1.0],
            ..boxed(4.0, 1.0)
        })
        .unwrap();
    run(physics, 0.5);
    // Half a second of fall is about 1.2 m.
    assert!((1.5..2.0).contains(&height(physics, cube)));
    run(physics, 4.0);
    for (id, wanted) in [(cube, 0.5), (ball, 0.25), (capsule, 0.25)] {
        let pose = physics.pose(id).unwrap();
        assert!(
            near(pose.position[1], wanted),
            "{pose:?}, not {wanted} high"
        );
        assert!(pose.exact);
    }
}

#[test]
fn a_body_rests_on_a_triangle_mesh() {
    let physics = &mut *world();
    let corners = [
        [-5.0, 0.0, -5.0],
        [-5.0, 0.0, 5.0],
        [5.0, 0.0, 5.0],
        [5.0, 0.0, -5.0],
    ];
    let mesh = |indices: Vec<[u32; 3]>| Body {
        shape: Shape::Mesh {
            positions: corners.to_vec().into(),
            indices: indices.into(),
        },
        position: [100.0, 0.0, 0.0],
        motion: Motion::Static,
        ..Body::default()
    };
    physics.add(mesh(vec![[0, 1, 2], [0, 2, 3]])).unwrap();
    let body = physics.add(boxed(100.0, 1.0)).unwrap();
    run(physics, 3.0);
    assert!(near(height(physics, body), 0.5));

    let flat = physics.add(mesh(vec![[0, 0, 1]]));
    assert!(matches!(flat, Err(Error::Driver { .. })), "{flat:?}");
    let moving = physics.add(Body {
        motion: Motion::Dynamic,
        ..mesh(vec![[0, 1, 2]])
    });
    assert!(
        matches!(moving, Err(Error::UnservedRole { .. })),
        "{moving:?}"
    );
    // Neither left anything behind that fails a step.
    run(physics, 0.1);
}

#[test]
fn a_body_removed_is_gone_and_what_rested_on_it_falls() {
    let physics = &mut *world();
    floor(physics, 200.0);
    let lower = physics.add(boxed(200.0, 0.5)).unwrap();
    let upper = physics.add(boxed(200.0, 1.5)).unwrap();
    // Long enough for both to fall asleep.
    run(physics, 3.0);
    assert!(near(height(physics, upper), 1.5));
    physics.remove(lower).unwrap();
    assert_eq!(physics.pose(lower), None);
    assert_eq!(physics.remove(lower), Err(Error::UnknownBody(lower)));
    run(physics, 3.0);
    assert!(near(height(physics, upper), 0.5));
    // Its slot goes to another body, its id to none.
    let next = physics.add(boxed(204.0, 5.0)).unwrap();
    assert_ne!(next, lower);
    assert_eq!(physics.pose(lower), None);
    assert_eq!(height(physics, next), 5.0);
}

#[test]
fn a_body_takes_a_speed_an_impulse_and_a_new_place() {
    let physics = &mut *world();
    let weightless = Body {
        gravity_scale: 0.0,
        damping: [0.0; 2],
        mass: Some(2.0),
        ..boxed(300.0, 5.0)
    };
    let id = physics.add(weightless).unwrap();
    physics.set_velocity(id, [1.0, 0.0, 0.0], None).unwrap();
    run(physics, 1.0);
    assert!(near(physics.pose(id).unwrap().position[0], 301.0));
    // 2 N·s on 2 kg is 1 m/s more.
    physics.impulse(id, [2.0, 0.0, 0.0], None).unwrap();
    run(physics, 1.0);
    assert!(near(physics.pose(id).unwrap().position[0], 303.0));
    physics
        .teleport(id, [300.0, 9.0, 0.0], Some([0.0, 2.0, 0.0, 0.0]))
        .unwrap();
    let pose = physics.pose(id).unwrap();
    assert_eq!(
        (pose.position, pose.rotation),
        ([300.0, 9.0, 0.0], [0.0, 1.0, 0.0, 0.0])
    );
    // Its speed is kept.
    run(physics, 1.0);
    assert!(near(physics.pose(id).unwrap().position[0], 302.0));
    // Away from the centre of mass, it turns as well.
    physics
        .impulse(id, [0.0, 0.0, 2.0], Some([303.0, 9.0, 0.0]))
        .unwrap();
    run(physics, 0.5);
    assert!(physics.pose(id).unwrap().rotation[1] < 0.999);
}

#[test]
fn debris_go_to_jolt_without_a_gpu_driver_and_meet_the_static_world_alone() {
    let physics = &mut *world();
    floor(physics, 400.0);
    let body = physics.add(boxed(400.0, 0.5)).unwrap();
    let debris = physics
        .add(Body {
            role: Role::Debris,
            ..boxed(400.0, 3.0)
        })
        .unwrap();
    let told = physics.take_notices().into_iter().any(
        |notice| matches!(notice, Notice::Fallback { driver, .. } if driver == debris::DRIVER),
    );
    assert!(told);
    run(physics, 3.0);
    // It fell through the body, down to the floor.
    assert!(near(height(physics, debris), 0.5));
    assert!(near(height(physics, body), 0.5));
}

#[test]
fn a_role_with_no_page_is_refused_by_name() {
    let physics = &mut *world();
    for role in Role::ALL {
        if matches!(role, Role::Prop | Role::Debris) {
            continue;
        }
        let refused = physics.add(Body {
            role,
            ..Body::default()
        });
        match refused {
            Err(Error::UnservedRole {
                role: named,
                drivers,
            }) => {
                assert_eq!(named, role);
                assert!(
                    drivers
                        .iter()
                        .any(|(name, why)| name == Jolt::NAME && why.contains(role.name()))
                );
            }
            other => panic!("{role:?}: {other:?}"),
        }
    }
}

#[test]
fn raw_words_reach_jolt() {
    let physics = &mut *world();
    let id = physics.add(boxed(500.0, 5.0)).unwrap();
    let jolt = physics.driver_mut::<Jolt>().unwrap();
    let slot = jolt.engine_id(id).unwrap() & layout::INDEX_MASK;
    // SAFETY: GRAVITY_SCALE is three words: its opcode, a slot, a float.
    unsafe { jolt.write(&[layout::GRAVITY_SCALE, slot, 0.0_f32.to_bits()]) };
    run(physics, 1.0);
    assert!(near(height(physics, id), 5.0));
}
