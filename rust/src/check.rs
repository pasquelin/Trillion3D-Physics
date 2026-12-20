//! The checks of what a game gives: each names the value it refuses.

use crate::Error;

pub(crate) fn invalid(why: String) -> Error {
    Error::InvalidBody(why)
}

pub(crate) fn finite(what: &str, values: &[f32]) -> Result<(), Error> {
    match values.iter().find(|value| !value.is_finite()) {
        None => Ok(()),
        Some(value) => Err(invalid(format!("{what} holds {value}, no finite number"))),
    }
}

pub(crate) fn above(what: &str, value: f32) -> Result<(), Error> {
    if value.is_finite() && value > 0.0 {
        return Ok(());
    }
    Err(invalid(format!("{what} is {value}, not a number above 0")))
}

pub(crate) fn not_below(what: &str, value: f32) -> Result<(), Error> {
    if value.is_finite() && value >= 0.0 {
        return Ok(());
    }
    Err(invalid(format!("{what} is {value}, not a number from 0")))
}

/// A vector or a quaternion at a length of 1, measured in 64 bits, where no finite one overflows.
pub(crate) fn unit<const N: usize>(what: &str, values: [f32; N]) -> Result<[f32; N], Error> {
    finite(what, &values)?;
    let wide = values.map(f64::from);
    let length = wide.iter().map(|value| value * value).sum::<f64>().sqrt();
    if length == 0.0 {
        return Err(invalid(format!("{what} is all zeros")));
    }
    Ok(wide.map(|value| (value / length) as f32))
}

/// The same refusal, said of the call `act` rather than of a body.
pub(crate) fn refused_by(act: &'static str) -> impl Fn(Error) -> Error {
    move |error| match error {
        Error::InvalidBody(reason) => Error::Refused { act, reason },
        other => other,
    }
}
