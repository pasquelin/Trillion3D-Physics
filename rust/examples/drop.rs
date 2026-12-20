//! A crate dropped on a floor: `cargo run --example drop`.

use trillion3d_physics::{Body, Config, Error, Motion, Physics, STEP, Shape};

fn main() -> Result<(), Error> {
    let mut physics = Physics::new(Config::default())?;
    physics.add(Body {
        shape: Shape::Box {
            half_extents: [10.0, 0.5, 10.0],
        },
        motion: Motion::Static,
        position: [0.0, -0.5, 0.0],
        ..Body::default()
    })?;
    // A prop by default: the role picks the engine.
    let dropped = physics.add(Body {
        position: [0.0, 5.0, 0.0],
        ..Body::default()
    })?;
    for step in 0..=180 {
        if step % 20 == 0 {
            let pose = physics.pose(dropped).expect("a body just added");
            println!(
                "{:.2} s: {:.3} m high",
                step as f32 * STEP,
                pose.position[1]
            );
        }
        physics.step(STEP)?;
    }
    Ok(())
}
