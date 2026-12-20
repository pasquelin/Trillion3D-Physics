//! The bodies of one world, each in the driver its role routes it to: the one place that knows
//! several drivers. A body is routed as it is added, and again when its driver stops.

use std::collections::{BTreeMap, HashSet};

use crate::{Body, BodyId, CheckedBody, Driver, Error, Motion, Pose, route};

mod acts;
#[cfg(test)]
mod tests;

/// What happened that no call's result tells.
#[derive(Clone, Debug, PartialEq)]
pub enum Notice {
    /// Bodies do not go to the driver their role prefers, told once a reason.
    Fallback {
        /// The driver left out, and why.
        driver: String,
        reason: String,
        /// The bodies that were in it and went on in another, from their last state known.
        moved: Vec<BodyId>,
        /// Those no other driver could take: they are gone.
        dropped: Vec<BodyId>,
    },
    /// What a driver lost while it went on, told once each: a budget too small, a body at no place.
    Warning { driver: String, message: String },
}

struct Entry {
    body: CheckedBody,
    /// Its driver's place among the world's.
    driver: usize,
}

pub(crate) struct World {
    drivers: Vec<Box<dyn Driver>>,
    /// By id, so that bodies leave a stopped driver in the order they came.
    held: BTreeMap<BodyId, Entry>,
    last: u64,
    /// Each driver left out and why, as told.
    told: HashSet<(String, String)>,
    notices: Vec<Notice>,
}

impl World {
    pub fn new(drivers: Vec<Box<dyn Driver>>) -> Self {
        Self {
            drivers,
            held: BTreeMap::new(),
            last: 0,
            told: HashSet::new(),
            notices: Vec::new(),
        }
    }

    pub fn drivers(&self) -> &[Box<dyn Driver>] {
        &self.drivers
    }

    pub fn drivers_mut(&mut self) -> &mut [Box<dyn Driver>] {
        &mut self.drivers
    }

    pub fn take_notices(&mut self) -> Vec<Notice> {
        for driver in &mut self.drivers {
            let name = driver.name();
            self.notices
                .extend(
                    driver
                        .take_warnings()
                        .into_iter()
                        .map(|message| Notice::Warning {
                            driver: name.into(),
                            message,
                        }),
                );
        }
        std::mem::take(&mut self.notices)
    }

    pub fn add(&mut self, body: Body) -> Result<BodyId, Error> {
        let body = CheckedBody::try_from(body)?;
        let id = BodyId(self.last + 1);
        let driver = self.place(id, &body)?;
        self.last = id.0;
        if body.stops_debris() {
            for other in &mut self.drivers {
                other.add_static(id, &body);
            }
        }
        self.held.insert(id, Entry { body, driver });
        Ok(id)
    }

    pub fn remove(&mut self, id: BodyId) -> Result<(), Error> {
        let Entry { body, driver } = self.held.remove(&id).ok_or(Error::UnknownBody(id))?;
        self.drivers[driver].remove(id);
        self.remove_static(id, &body);
        Ok(())
    }

    /// Tells every driver that a body left, where it is static.
    fn remove_static(&mut self, id: BodyId, body: &CheckedBody) {
        if body.motion == Motion::Static {
            for driver in &mut self.drivers {
                driver.remove_static(id);
            }
        }
    }

    pub fn step(&mut self, seconds: f32) -> Result<(), Error> {
        if !(seconds.is_finite() && seconds > 0.0) {
            return Err(Error::Refused {
                act: "step",
                reason: format!("{seconds} s is not a number above 0"),
            });
        }
        for at in 0..self.drivers.len() {
            if let Some(reason) = self.drivers[at].stopped() {
                self.leave(at, reason);
            }
        }
        // Every driver steps, whatever another answers: their clocks stay one.
        let mut failed = None;
        for driver in &mut self.drivers {
            if driver.stopped().is_some() {
                continue;
            }
            if let Err(reason) = driver.step(seconds) {
                failed.get_or_insert(Error::Driver {
                    driver: driver.name().into(),
                    reason,
                });
            }
        }
        failed.map_or(Ok(()), Err)
    }

    pub fn pose(&self, id: BodyId) -> Option<Pose> {
        self.drivers[self.held.get(&id)?.driver].pose(id)
    }

    /// Adds `body` to the driver that takes it; the host is told of each its role prefers to it.
    fn place(&mut self, id: BodyId, body: &CheckedBody) -> Result<usize, Error> {
        let mut ready = Vec::new();
        let mut refused = Vec::new();
        for name in body.role.drivers() {
            let answer = match self.named(name) {
                None => Err("this host has no such driver".into()),
                Some(at) => match self.drivers[at].stopped() {
                    Some(reason) => Err(reason),
                    None => self.drivers[at].serves(body),
                },
            };
            match answer {
                Ok(()) => ready.push(*name),
                Err(reason) => refused.push((name.to_string(), reason)),
            }
        }
        let chosen = route(body.role, &ready).and_then(|name| Some((name, self.named(name)?)));
        let Some((name, at)) = chosen else {
            return Err(Error::UnservedRole {
                role: body.role,
                drivers: refused,
            });
        };
        self.drivers[at]
            .add(id, body)
            .map_err(|reason| Error::Driver {
                driver: name.into(),
                reason,
            })?;
        // Each one preferred to the chosen refused, and `refused` is in the role's order.
        let drivers = body.role.drivers().iter();
        let preferred = drivers.take_while(|other| **other != name).count();
        for (driver, reason) in refused.into_iter().take(preferred) {
            self.tell(driver, reason, Vec::new(), Vec::new());
        }
        Ok(at)
    }

    fn named(&self, name: &str) -> Option<usize> {
        self.drivers.iter().position(|driver| driver.name() == name)
    }

    /// Takes every body out of a driver that stopped, and adds it to the next of its role.
    fn leave(&mut self, from: usize, reason: String) {
        let ids: Vec<BodyId> = self
            .held
            .iter()
            .filter(|(_, e)| e.driver == from)
            .map(|(id, _)| *id)
            .collect();
        if ids.is_empty() {
            return;
        }
        let (mut moved, mut dropped) = (Vec::new(), Vec::new());
        for id in ids {
            let Some(Entry { body, .. }) = self.held.remove(&id) else {
                continue;
            };
            let state = self.drivers[from].state(id).unwrap_or_else(|| body.state());
            self.drivers[from].remove(id);
            // A state that is no finite place is no place to go on from.
            let placed = body
                .at(state)
                .and_then(|body| self.place(id, &body).map(|driver| Entry { body, driver }));
            match placed {
                Ok(entry) => {
                    self.held.insert(id, entry);
                    moved.push(id);
                }
                Err(_) => {
                    dropped.push(id);
                    self.remove_static(id, &body);
                }
            }
        }
        let name = self.drivers[from].name().to_owned();
        self.tell(name, reason, moved, dropped);
    }

    /// Tells the host, once a reason, or each time bodies went with it.
    fn tell(&mut self, driver: String, reason: String, moved: Vec<BodyId>, dropped: Vec<BodyId>) {
        let first = self.told.insert((driver.clone(), reason.clone()));
        let news = !moved.is_empty() || !dropped.is_empty();
        if news {
            // Their way out of the driver told the same as each was placed: said once, with them.
            self.notices.retain(|notice| {
                !matches!(notice, Notice::Fallback { driver: d, reason: r, moved, dropped }
                    if *d == driver && *r == reason && moved.is_empty() && dropped.is_empty())
            });
        }
        if first || news {
            self.notices.push(Notice::Fallback {
                driver,
                reason,
                moved,
                dropped,
            });
        }
    }
}
