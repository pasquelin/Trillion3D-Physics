//! The process's one world: in a file of its own, so in a process of its own.

use trillion3d_physics::{Body, Config, Error, Physics, STEP, jolt::Budget};

fn refusal(config: Config) -> Error {
    Physics::new(config).err().expect("a refusal")
}

#[test]
fn a_second_world_is_refused_on_any_thread_and_for_good() {
    // Settings out of range take nothing: the world is still to be had.
    let jolt = Budget {
        bodies: 0,
        ..Budget::default()
    };
    assert!(matches!(
        refusal(Config {
            jolt,
            ..Config::default()
        }),
        Error::InvalidConfig(_)
    ));
    let gravity = [0.0, f32::NAN, 0.0];
    assert!(matches!(
        refusal(Config {
            gravity,
            ..Config::default()
        }),
        Error::InvalidConfig(_)
    ));

    let jolt = Budget {
        bodies: 2,
        threads: 2,
        ..Budget::default()
    };
    let mut first = Physics::new(Config {
        jolt,
        ..Config::default()
    })
    .expect("the first world");
    assert_eq!(refusal(Config::default()), Error::WorldTaken);
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| assert_eq!(refusal(Config::default()), Error::WorldTaken));
        }
    });

    // The first is none the worse, on another thread too, and keeps to its budget.
    let body = first.add(Body::default()).unwrap();
    let mut first = std::thread::spawn(move || {
        first.step(STEP).unwrap();
        first
    })
    .join()
    .unwrap();
    assert!(first.pose(body).unwrap().position[1] < 0.0);
    first
        .add(Body {
            position: [5.0, 0.0, 0.0],
            ..Body::default()
        })
        .unwrap();
    let full = first.add(Body::default()).unwrap_err();
    assert!(
        full.to_string().contains("its 2 places are taken"),
        "{full}"
    );

    drop(first);
    assert_eq!(refusal(Config::default()), Error::WorldTaken);
}
