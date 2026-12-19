// Printed from core/roles.json by core/printRoles.ts: edit the table, never this file.

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Role {
    Prop,
    Character,
    Ragdoll,
    Vehicle,
    Wall,
    Cloth,
    Hair,
    Crowd,
    Debris,
}

impl Role {
    pub const ALL: [Role; 9] = [
        Role::Prop,
        Role::Character,
        Role::Ragdoll,
        Role::Vehicle,
        Role::Wall,
        Role::Cloth,
        Role::Hair,
        Role::Crowd,
        Role::Debris,
    ];

    pub const fn name(self) -> &'static str {
        match self {
            Role::Prop => "prop",
            Role::Character => "character",
            Role::Ragdoll => "ragdoll",
            Role::Vehicle => "vehicle",
            Role::Wall => "wall",
            Role::Cloth => "cloth",
            Role::Hair => "hair",
            Role::Crowd => "crowd",
            Role::Debris => "debris",
        }
    }

    /// The drivers that can run it, the preferred one first.
    pub const fn drivers(self) -> &'static [&'static str] {
        match self {
            Role::Prop => &["jolt"],
            Role::Character => &["jolt"],
            Role::Ragdoll => &["jolt"],
            Role::Vehicle => &["jolt"],
            Role::Wall => &["jolt"],
            Role::Cloth => &["jolt"],
            Role::Hair => &["jolt"],
            Role::Crowd => &["jolt"],
            Role::Debris => &["debris-gpu", "jolt"],
        }
    }

    /// Whether it collides with the static bodies alone.
    pub const fn meets_static_only(self) -> bool {
        match self {
            Role::Prop => false,
            Role::Character => false,
            Role::Ragdoll => false,
            Role::Vehicle => false,
            Role::Wall => false,
            Role::Cloth => false,
            Role::Hair => false,
            Role::Crowd => false,
            Role::Debris => true,
        }
    }
}
