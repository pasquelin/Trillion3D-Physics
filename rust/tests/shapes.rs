//! Shapes made of points, parts, triangles or heights.

use trillion3d_physics::{Body, Error, Motion, Part, Role, STEP, Shape};

mod support;
use support::{boxed, floor, height, near, run, world};

#[test]
fn a_cylinder_a_hull_and_a_compound_fall_and_rest() {
    let physics = &mut *world();
    floor(physics, 300.0);
    let cylinder = |half_height, radius| Shape::Cylinder {
        half_height,
        radius,
    };
    let corner = |k: u32, axis: u32| if k >> axis & 1 == 1 { 0.5 } else { -0.5 };
    let points = (0..8).map(|k| [corner(k, 0), corner(k, 1), corner(k, 2)]);
    let half_extents = |x, y, z| Shape::Box {
        half_extents: [x, y, z],
    };
    // Two feet a metre high bear a plate: the body's own place is between the feet's tops.
    let table = [
        Part::at([0.0, 0.1, 0.0], half_extents(1.0, 0.1, 1.0)),
        Part::at([-0.8, -0.5, 0.0], cylinder(0.5, 0.2)),
        Part::at([0.8, -0.5, 0.0], half_extents(0.2, 0.5, 0.9)),
    ];
    let shapes = [
        (cylinder(0.5, 0.4), 0.5),
        (
            Shape::Hull {
                points: points.collect(),
            },
            0.5,
        ),
        (
            Shape::Compound {
                parts: table.into(),
            },
            1.0,
        ),
    ];
    let mut dropped = Vec::new();
    for (k, (shape, wanted)) in shapes.into_iter().enumerate() {
        let body = Body {
            shape,
            ..boxed(296.0 + 4.0 * k as f32, 1.5)
        };
        dropped.push((physics.add(body).unwrap(), wanted));
    }
    run(physics, 3.0);
    for (id, wanted) in dropped {
        assert!(near(height(physics, id), wanted), "{:?}", physics.pose(id));
    }
}

#[test]
fn a_ball_rests_on_a_height_field_and_falls_through_its_hole() {
    let physics = &mut *world();
    let field = |motion| Body {
        motion,
        position: [400.0, 0.0, 0.0],
        shape: Shape::HeightField {
            samples: 8,
            scale: [1.0, 2.0, 1.0],
            heights: vec![0.5; 64].into(),
            holes: Some((0..49).map(|k| k % 7 < 3).collect()),
        },
        ..Body::default()
    };
    physics.add(field(Motion::Static)).unwrap();
    let [held, lost] = [405.0, 401.5].map(|x| {
        let ball = Body {
            shape: Shape::Sphere { radius: 0.2 },
            position: [x, 3.0, 3.5],
            ..Body::default()
        };
        physics.add(ball).unwrap()
    });
    run(physics, 3.0);
    assert!(near(height(physics, held), 1.2));
    assert!(height(physics, lost) < -5.0);
    let moving = physics.add(field(Motion::Kinematic));
    assert!(matches!(moving, Err(Error::UnservedRole { .. })));
}

#[test]
fn a_hull_of_no_volume_is_refused_and_a_mesh_may_be_kinematic() {
    let physics = &mut *world();
    let line = Shape::Hull {
        points: (0..4).map(|k| [k as f32, 0.0, 0.0]).collect(),
    };
    let flat = physics.add(Body {
        shape: line,
        ..Body::default()
    });
    assert!(matches!(flat, Err(Error::Driver { .. })), "{flat:?}");
    let mesh = Shape::Mesh {
        positions: vec![
            [-5.0, 0.0, -5.0],
            [-5.0, 0.0, 5.0],
            [5.0, 0.0, 5.0],
            [5.0, 0.0, -5.0],
        ]
        .into(),
        indices: vec![[0, 1, 2], [0, 2, 3]].into(),
    };
    let ground = physics
        .add(Body {
            shape: mesh,
            motion: Motion::Kinematic,
            position: [500.0, 0.0, 0.0],
            ..Body::default()
        })
        .unwrap();
    let cube = physics.add(boxed(500.0, 0.5)).unwrap();
    for k in 1..=60 {
        let up = k as f32 / 60.0;
        physics.move_to(ground, [500.0, up, 0.0], None).unwrap();
        physics.step(STEP).unwrap();
    }
    assert!((height(physics, cube) - 1.5).abs() < 0.05);
}

#[test]
fn a_height_field_jolt_cannot_hold_is_refused() {
    let physics = &mut *world();
    let mut field = |samples: u32, scale| {
        let shape = Shape::HeightField {
            samples,
            scale,
            heights: vec![0.0; samples.pow(2) as usize].into(),
            holes: None,
        };
        physics.add(Body {
            shape,
            motion: Motion::Static,
            position: [700.0, 0.0, 0.0],
            ..Body::default()
        })
    };
    for scale in [
        [0.0, 1.0, 1.0],
        [1.0, 1.0, 0.0],
        [-1.0, 1.0, 1.0],
        [1.0, -1.0, 1.0],
        [1.0, 1.0, f32::NAN],
    ] {
        let refused = field(3, scale);
        assert!(matches!(refused, Err(Error::InvalidBody(_))), "{refused:?}");
    }
    let small = field(2, [1.0; 3]);
    assert!(matches!(small, Err(Error::InvalidBody(_))), "{small:?}");
    assert!(field(3, [1.0, 0.0, 1.0]).is_ok());
}

#[test]
fn fast_debris_do_not_pass_through_a_floor_of_triangles() {
    let physics = &mut *world();
    physics
        .add(Body {
            shape: Shape::Mesh {
                positions: [(-20.0, -20.0), (-20.0, 20.0), (20.0, 20.0), (20.0, -20.0)]
                    .map(|(x, z)| [x, 0.0, z])
                    .into(),
                indices: [[0, 1, 2], [0, 2, 3]].into(),
            },
            motion: Motion::Static,
            position: [800.0, 0.0, 0.0],
            ..Body::default()
        })
        .unwrap();
    // Sticks whose fall crosses a whole thickness in one step, each from its own height.
    let sticks: Vec<_> = (0..60_u8)
        .map(|k| {
            let (column, row) = (f32::from(k % 10), f32::from(k / 10));
            let stick = Body {
                role: Role::Debris,
                shape: Shape::Box {
                    half_extents: [0.05, 0.05, 0.25],
                },
                position: [
                    791.0 + 2.0 * column,
                    4.0 + f32::from(k) * 0.037,
                    2.0 * row - 5.0,
                ],
                linear: [0.0, -8.0, 0.0],
                ..Body::default()
            };
            physics.add(stick).unwrap()
        })
        .collect();
    run(physics, 5.0);
    let under = sticks.iter().filter(|id| height(physics, **id) < -0.1);
    assert_eq!(under.count(), 0);
}
