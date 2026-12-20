//! Collision filters. A body is on one channel of 64, and answers each channel by a stop, a sense or
//! nothing. Two bodies meet by the lesser of their two answers.

use crate::{Error, check::invalid};

/// The channels bodies are on when the game names none. Take your own from 14 up: the library keeps
/// those below.
pub mod channel {
    /// Static bodies, and no other body: what debris stop on.
    pub const STATIC: u8 = 0;
    /// Kinematic and dynamic bodies.
    pub const MOVING: u8 = 5;
    /// Sensors, which no query meets unless it names this channel.
    pub const SENSOR: u8 = 8;
}

const COUNT: u8 = 64;

/// A set of channels.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Channels(u64);

impl Channels {
    pub const ALL: Self = Self(u64::MAX);
    pub const NONE: Self = Self(0);

    /// The channels listed.
    ///
    /// # Panics
    ///
    /// When one is over 63: while it compiles, in a constant.
    pub const fn of(channels: &[u8]) -> Self {
        let (mut bits, mut at) = (0, 0);
        while at < channels.len() {
            assert!(channels[at] < COUNT, "a channel is from 0 to 63");
            bits |= 1 << channels[at];
            at += 1;
        }
        Self(bits)
    }

    pub const fn contains(self, channel: u8) -> bool {
        channel < COUNT && self.0 & (1 << channel) != 0
    }

    /// These channels less those of `others`.
    pub const fn without(self, others: Self) -> Self {
        Self(self.0 & !others.0)
    }

    /// The set as command words read it: its low word, then its high one.
    pub(crate) fn words(self) -> [u32; 2] {
        [self.0 as u32, (self.0 >> 32) as u32]
    }
}

/// What a body is to the others. [`Filter::on`] gives the usual answers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Filter {
    /// The channel it is on, from 0 to 63.
    pub channel: u8,
    /// The channels it stops on, less those it senses.
    pub stops: Channels,
    /// The channels it passes through and reports as contacts.
    pub senses: Channels,
}

impl Filter {
    /// A body on `channel` that stops on every channel.
    pub const fn on(channel: u8) -> Self {
        Self {
            channel,
            stops: Channels::ALL,
            senses: Channels::NONE,
        }
    }

    pub(crate) fn check(&self) -> Result<(), Error> {
        if self.channel < COUNT {
            return Ok(());
        }
        Err(invalid(format!(
            "{} is no channel: a whole number from 0 to 63",
            self.channel
        )))
    }
}
