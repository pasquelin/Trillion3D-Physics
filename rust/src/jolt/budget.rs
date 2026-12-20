use crate::Error;

/// What the Jolt driver may hold. Its memory is taken as it opens, and grows with its bodies.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Budget {
    /// The most bodies at once.
    pub bodies: u32,
    /// The most pairs of bodies near each other in one step.
    pub body_pairs: u32,
    /// The most contacts in one step.
    pub contact_constraints: u32,
    /// The threads a step runs on, the caller's included. The result is the same on any number.
    pub threads: u32,
}

impl Default for Budget {
    fn default() -> Self {
        Self {
            bodies: 16384,
            body_pairs: 65536,
            contact_constraints: 32768,
            threads: 1,
        }
    }
}

impl Budget {
    pub(super) fn check(&self) -> Result<(), Error> {
        for (name, value, most) in [
            // Jolt names a body in 23 bits, and keeps a slot for a character.
            ("bodies", self.bodies, (1 << 23) - 1),
            ("body_pairs", self.body_pairs, 1 << 20),
            ("contact_constraints", self.contact_constraints, 1 << 20),
            // Jolt splits a step for 32 threads at most (`PhysicsUpdateContext::cMaxConcurrency`).
            ("threads", self.threads, 32),
        ] {
            if !(1..=most).contains(&value) {
                return Err(Error::InvalidConfig(format!(
                    "jolt.{name} is {value}, not from 1 to {most}"
                )));
            }
        }
        Ok(())
    }
}
