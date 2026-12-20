use std::fmt;

use crate::{BodyId, JointId, Role};

/// Why a call was refused. Nothing was done, unless the variant says otherwise.
#[derive(Clone, Debug, PartialEq)]
pub enum Error {
    /// The process has had its one world already, this one or another's.
    WorldTaken,
    /// A setting of the [`Config`](crate::Config) is out of its range.
    InvalidConfig(String),
    /// A field of a body, or a value given for it, makes no sense.
    InvalidBody(String),
    /// No driver takes the body: each driver of its role, and why it does not.
    UnservedRole {
        role: Role,
        drivers: Vec<(String, String)>,
    },
    /// No body has this id, or it was removed.
    UnknownBody(BodyId),
    /// No joint has this id, or it was removed, alone or with one of its bodies.
    UnknownJoint(JointId),
    /// The call cannot be done so: of this body, or with this value.
    Refused { act: &'static str, reason: String },
    /// A driver failed. After a failed step, the other drivers have stepped.
    Driver { driver: String, reason: String },
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::WorldTaken => {
                f.write_str("this process has had its one physics world: the C library holds one")
            }
            Self::InvalidConfig(why) => write!(f, "the physics cannot start: {why}"),
            Self::InvalidBody(why) => write!(f, "invalid body: {why}"),
            Self::UnservedRole { role, drivers } => {
                write!(f, "no driver serves this \"{}\" body", role.name())?;
                for (name, reason) in drivers {
                    write!(f, ". {name}: {reason}")?;
                }
                Ok(())
            }
            Self::UnknownBody(id) => write!(f, "no body has the id {id}"),
            Self::UnknownJoint(id) => write!(f, "no joint has the id {id}"),
            Self::Refused { act, reason } => write!(f, "{act}: {reason}"),
            Self::Driver { driver, reason } => write!(f, "the driver {driver} failed: {reason}"),
        }
    }
}

impl std::error::Error for Error {}
