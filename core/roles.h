// Printed from core/roles.json by core/printRoles.ts: edit the table, never this file.
#pragma once

#include <cstdint>

namespace trillion {

enum class Role : uint32_t { Prop = 0, Character = 1, Ragdoll = 2, Vehicle = 3, Wall = 4, Cloth = 5, Hair = 6, Crowd = 7, Debris = 8 };

struct RoleEntry {
  const char *name;
  /// The drivers that can run it, the preferred one first; `driverCount` of them.
  const char *drivers[2];
  uint32_t driverCount;
  /// It collides with the static bodies alone.
  bool meetsStaticOnly;
};

/// Each role's entry, by `Role`.
constexpr RoleEntry ROLES[] = {
    {"prop", {"jolt"}, 1, false},
    {"character", {"jolt"}, 1, false},
    {"ragdoll", {"jolt"}, 1, false},
    {"vehicle", {"jolt"}, 1, false},
    {"wall", {"jolt"}, 1, false},
    {"cloth", {"jolt"}, 1, false},
    {"hair", {"jolt"}, 1, false},
    {"crowd", {"jolt"}, 1, false},
    {"debris", {"debris-gpu", "jolt"}, 2, true},
};

}  // namespace trillion
