//! Contacts, sensors, collision filters and scene queries.

use trillion3d_physics::{
    Body, BodyId, Channels, Contact, Error, Filter, Motion, Physics, QueryOptions, Role, STEP,
    Shape, channel,
};

mod support;
use support::{all_near, boxed, floor, heard, height, kinds, near, place, run, world};

const DOWN: [f32; 3] = [0.0, -40.0, 0.0];

fn ball(x: f32, height: f32, radius: f32) -> Body {
    Body {
        shape: Shape::Sphere { radius },
        ..boxed(x, height)
    }
}

/// The first body under `x`.
fn under(physics: &mut Physics, x: f32, options: QueryOptions) -> Option<BodyId> {
    let hit = physics.cast_ray([x, 20.0, 0.0], DOWN, &options).unwrap();
    hit.and_then(|hit| hit.id)
}

#[test]
fn a_body_that_asks_hears_who_it_touches_and_when_it_ends() {
    let physics = &mut *world();
    let ground = floor(physics, 0.0);
    let body = Body {
        mass: Some(2.0),
        contacts: true,
        restitution: 0.0,
        ..ball(1.0, 2.0, 0.5)
    };
    let told = physics.add(body).unwrap();
    physics.add(ball(5.0, 2.0, 0.5)).unwrap();
    let contacts = heard(physics, 60, ground);
    let [
        Contact::Enter {
            a,
            b,
            passes,
            impulse,
            point,
        },
    ] = contacts[..]
    else {
        panic!("{contacts:?}");
    };
    assert_eq!((a, b, passes), (ground, told, false));
    // It lands at about 5.4 m/s.
    assert!((8.0..18.0).contains(&impulse), "{impulse}");
    // On one of the two, which overlap by what it fell in the step.
    assert!(near(point[0], 1.0) && point[1].abs() < 0.1 && near(point[2], 0.0));
    physics.set_velocity(told, [0.0, 5.0, 0.0], None).unwrap();
    assert_eq!(kinds(&heard(physics, 10, ground)), [(false, ground, told)]);
}

#[test]
fn a_body_removed_or_asleep_leaves_what_it_touches() {
    let physics = &mut *world();
    let ground = floor(physics, 100.0);
    let told = |x| Body {
        contacts: true,
        ..boxed(x, 0.5)
    };
    let gone = physics.add(told(98.0)).unwrap();
    assert_eq!(kinds(&heard(physics, 5, ground)), [(true, ground, gone)]);
    physics.remove(gone).unwrap();
    // Its slot is taken and the commands run before the step tells its leave.
    let cube = physics.add(told(102.0)).unwrap();
    assert_eq!(under(physics, 102.0, QueryOptions::default()), Some(cube));
    let (enter, leave) = ((true, ground, cube), (false, ground, cube));
    let mut first = kinds(&heard(physics, 1, ground));
    first.sort();
    assert_eq!(first, [(false, ground, gone), enter]);
    assert_eq!(kinds(&heard(physics, 120, ground)), [leave]);
    physics.impulse(cube, [100.0, 0.0, 0.0], None).unwrap();
    assert_eq!(kinds(&heard(physics, 2, ground)), [enter]);
    physics.remove(cube).unwrap();
    run(physics, STEP);
}

#[test]
fn a_sensor_tells_what_goes_through_it_and_stops_nothing() {
    let physics = &mut *world();
    let zone = physics
        .add(Body {
            motion: Motion::Static,
            sensor: true,
            ..ball(200.0, 5.0, 1.0)
        })
        .unwrap();
    let falling = physics.add(ball(200.0, 8.0, 0.2)).unwrap();
    let door = physics
        .add(Body {
            motion: Motion::Kinematic,
            ..ball(197.0, 5.0, 0.2)
        })
        .unwrap();
    let mut told = Vec::new();
    for k in 1..=90 {
        let x = 197.0 + k as f32 / 10.0;
        physics.move_to(door, [x, 5.7, 0.0], None).unwrap();
        told.extend(heard(physics, 1, zone));
    }
    for id in [falling, door] {
        let own: Vec<_> = told
            .iter()
            .copied()
            .filter(|contact| kinds(&[*contact])[0].2 == id)
            .collect();
        assert_eq!(kinds(&own), [(true, zone, id), (false, zone, id)]);
        assert!(matches!(
            own[0],
            Contact::Enter {
                passes: true,
                impulse: 0.0,
                ..
            }
        ));
    }
    // Nothing held it.
    assert!(height(physics, falling) < 0.0);
}

#[test]
fn bodies_stop_on_the_channels_both_stop_and_report_those_they_sense() {
    const GHOST: u8 = 20;
    let physics = &mut *world();
    floor(physics, 300.0);
    let filters = [
        Filter {
            stops: Channels::of(&[channel::STATIC]),
            ..Filter::on(GHOST)
        },
        Filter {
            senses: Channels::of(&[channel::MOVING]),
            ..Filter::on(GHOST)
        },
        Filter::on(21),
    ];
    let mut pairs = Vec::new();
    for (k, filter) in filters.into_iter().enumerate() {
        let x = 296.0 + 4.0 * k as f32;
        let under = physics.add(boxed(x, 0.5)).unwrap();
        let dropped = Body {
            filter: Some(filter),
            contacts: true,
            restitution: 0.0,
            ..ball(x, 3.0, 0.3)
        };
        pairs.push((under, physics.add(dropped).unwrap()));
    }
    let told = heard(physics, 150, pairs[0].0);
    let met = |(a, b)| kinds(&told).contains(&(true, a, b));
    assert_eq!(
        [met(pairs[0]), met(pairs[1]), met(pairs[2])],
        [false, true, true]
    );
    for ((_, id), wanted) in pairs.into_iter().zip([0.3, 0.3, 1.3]) {
        assert!(near(height(physics, id), wanted), "{:?}", physics.pose(id));
    }
}

#[test]
fn debris_tell_contacts_only_where_they_ask_and_pass_what_does_not_stop_them() {
    let physics = &mut *world();
    let ground = floor(physics, 400.0);
    let debris = |x| Body {
        role: Role::Debris,
        restitution: 0.0,
        ..ball(x, 4.0, 0.2)
    };
    for (x, sensor, filter) in [(400.0, true, None), (402.0, false, Some(Filter::on(20)))] {
        let passed = Body {
            motion: Motion::Static,
            sensor,
            filter,
            ..ball(x, 2.0, 0.5)
        };
        physics.add(passed).unwrap();
    }
    let telling = physics
        .add(Body {
            contacts: true,
            ..debris(402.0)
        })
        .unwrap();
    let silent = physics.add(debris(400.0)).unwrap();
    let told = kinds(&heard(physics, 90, ground));
    assert_eq!(told[0], (true, ground, telling));
    assert!(told.iter().all(|(_, _, b)| *b == telling), "{told:?}");
    assert!(near(height(physics, silent), 0.2) && near(height(physics, telling), 0.2));
    for body in [
        Body {
            sensor: true,
            ..debris(0.0)
        },
        Body {
            filter: Some(Filter::on(20)),
            ..debris(0.0)
        },
        Body {
            motion: Motion::Kinematic,
            ..debris(0.0)
        },
    ] {
        assert!(matches!(physics.add(body), Err(Error::InvalidBody(_))));
    }
}

#[test]
fn rays_and_shapes_meet_the_channels_they_name() {
    let physics = &mut *world();
    let ground = floor(physics, 500.0);
    let team = physics
        .add(Body {
            filter: Some(Filter::on(20)),
            ..ball(500.0, 3.0, 1.0)
        })
        .unwrap();
    let sensor = physics
        .add(Body {
            motion: Motion::Static,
            sensor: true,
            ..ball(500.0, 6.0, 1.0)
        })
        .unwrap();
    physics
        .add(Body {
            role: Role::Debris,
            ..ball(500.0, 9.0, 1.0)
        })
        .unwrap();
    let only = |channels: &[u8]| QueryOptions {
        channels: Channels::of(channels),
        ..QueryOptions::default()
    };
    // All were added since the last step.
    for (options, wanted) in [
        (QueryOptions::default(), Some(team)),
        (only(&[channel::STATIC]), Some(ground)),
        (only(&[channel::SENSOR]), Some(sensor)),
        (only(&[]), None),
        (
            QueryOptions {
                ignore: Some(team),
                ..QueryOptions::default()
            },
            Some(ground),
        ),
    ] {
        assert_eq!(under(physics, 500.0, options), wanted);
    }
    let any = QueryOptions::default();
    let origin = [500.0, 20.0, 0.0];
    let ray = physics.cast_ray(origin, DOWN, &any).unwrap().unwrap();
    assert!((ray.fraction - 0.4).abs() < 1e-4 && all_near(ray.normal, [0.0, 1.0, 0.0]));
    let shape = Shape::Sphere { radius: 0.5 };
    let aside = [505.0, 20.5, 0.0];
    let swept = physics.cast_shape(&shape, aside, DOWN, &any).unwrap();
    assert!((swept.unwrap().fraction - 0.5).abs() < 1e-3);
    let long = Shape::Box {
        half_extents: [0.1, 3.0, 0.1],
    };
    let turns = [
        ([0.0, 0.0, 0.0, 1.0], vec![ground, team]),
        // Lying along x, it meets the ball alone.
        ([0.0, 0.0, 1.0, 1.0], vec![team]),
    ];
    for (rotation, wanted) in turns {
        let mut met = physics
            .overlap(&long, place(physics, team), rotation, &any)
            .unwrap();
        met.sort();
        assert_eq!(met, wanted);
    }
    let cylinder = Shape::Cylinder {
        half_height: 1.0,
        radius: 1.0,
    };
    let flat = Shape::Sphere { radius: 0.0 };
    physics.remove(sensor).unwrap();
    let gone = QueryOptions {
        ignore: Some(sensor),
        ..any
    };
    for refused in [
        physics.cast_ray(origin, [0.0; 3], &any),
        physics.cast_ray([f32::NAN; 3], DOWN, &any),
        physics.cast_ray(origin, DOWN, &gone),
        physics.cast_shape(&cylinder, origin, DOWN, &any),
        physics.cast_shape(&flat, origin, DOWN, &any),
    ] {
        assert!(matches!(refused, Err(Error::Refused { .. })), "{refused:?}");
    }
}
