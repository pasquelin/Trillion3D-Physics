//! Rigid bodies in the real Jolt.

use trillion3d_physics::{
    Body, Error, Motion, Notice, QueryOptions, Role, STEP, Shape, debris,
    jolt::{Budget, Jolt, layout},
};

mod support;
use support::{boxed, floor, height, near, run, world};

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

/// The ADD of a ball of radius 1 at `place`, in the slot `from_last` places before the last one.
fn raw_ball(from_last: u32, motion: u32, filter: u32, place: [f32; 3]) -> Vec<u32> {
    let slot = Budget::default().bodies - 1 - from_last;
    let mut words = vec![layout::ADD, slot, motion, filter, layout::SPHERE, 0];
    let floats = [
        &place[..],
        &[0.0, 0.0, 0.0, 1.0],
        &[1.0, 0.0, 0.0],
        &[1.0, 0.0, 0.5, 0.0, 1.0, 0.0, 0.0],
        &[0.0, 0.0],
        &[47.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0],
    ];
    words.extend(floats.concat().iter().map(|value: &f32| value.to_bits()));
    assert_eq!(words.len(), layout::ADD_WORDS as usize);
    words
}

#[test]
fn a_body_of_raw_words_has_one_pose_record_however_many_queries_follow() {
    let physics = &mut *world();
    let id = physics.add(boxed(700.0, 5.0)).unwrap();
    // SAFETY: one whole ADD, which counts no vertex and no index.
    unsafe {
        let words = raw_ball(1, 2, 1, [710.0, 500.0, 0.0]);
        physics.driver_mut::<Jolt>().unwrap().write(&words);
    }
    physics.step(STEP).unwrap();
    for x in 0..3 {
        // A command that waits has the query run the library.
        physics
            .teleport(id, [700.0, 5.0 + x as f32, 0.0], None)
            .unwrap();
        let options = QueryOptions::default();
        physics
            .cast_ray([705.0, 9.0, 0.0], [0.0, -9.0, 0.0], &options)
            .unwrap();
    }
    assert_eq!(physics.driver::<Jolt>().unwrap().raw_poses().len(), 1);
}

#[test]
fn a_shape_refused_is_heard_of_however_many_words_it_takes() {
    let physics = &mut *world();
    // All in one plane: a hull of no volume, in over a million words.
    let points = (0..400_000_u32)
        .map(|k| [(k % 1000) as f32 * 0.01, 0.0, (k / 1000) as f32 * 0.01])
        .collect();
    let flat = Body {
        shape: Shape::Hull { points },
        position: [900.0, 50.0, 0.0],
        ..Body::default()
    };
    assert!(physics.add(flat).is_err());
    physics.step(STEP).unwrap();
}

#[test]
fn a_query_gives_no_id_to_a_body_of_raw_words() {
    let physics = &mut *world();
    let place = [600.0, 5.0, 0.0];
    // Static, under the library's own filter of still ground.
    let words = raw_ball(0, 0, 0, place);
    // SAFETY: one whole ADD, which counts no vertex and no index.
    unsafe { physics.driver_mut::<Jolt>().unwrap().write(&words) };
    let options = QueryOptions::default();
    let hit = physics.cast_ray([600.0, 9.0, 0.0], [0.0, -9.0, 0.0], &options);
    let hit = hit.unwrap().unwrap();
    assert!(hit.id.is_none() && near(hit.point[1], 6.0));
    let shape = Shape::Sphere { radius: 2.0 };
    let met = physics.overlap(&shape, place, [0.0, 0.0, 0.0, 1.0], &options);
    assert_eq!(met, Ok(vec![]));
}
