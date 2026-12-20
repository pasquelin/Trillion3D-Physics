use crate::Role;

/// The driver of a body of `role`: the first its role prefers among `host`, the names of those
/// ready to take it; none when no one is.
pub fn route(role: Role, host: &[&str]) -> Option<&'static str> {
    role.drivers()
        .iter()
        .copied()
        .find(|name| host.contains(name))
}
