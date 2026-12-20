// Prints `roles.json`, the one table of roles, for each language: `node core/printRoles.ts`, and
// `--check` to refuse a stale file.
import { readFileSync } from 'node:fs'
import { print } from './printed.ts'

type Role = { drivers: string[]; meets: 'all' | 'static' }
type Table = Record<string, Role>

const HEAD = 'Printed from core/roles.json by core/printRoles.ts: edit the table, never this file.'
const ABOUT = {
  drivers: 'the drivers that can run it, the preferred one first',
  meets: 'what it collides with: every body, or the static ones alone',
}

/** The table read and checked: each role names a driver at least, each once. */
export function rolesFrom(text: string): Table {
  const table = JSON.parse(text) as Table
  for (const [name, { drivers, meets }] of Object.entries(table)) {
    if (!/^[a-z]+$/.test(name))
      throw new Error(`role "${name}": its name is not one lower case word`)
    if (!drivers.length || new Set(drivers).size !== drivers.length)
      throw new Error(`role "${name}": its drivers are none, or one is named twice`)
    if (meets !== 'all' && meets !== 'static')
      throw new Error(`role "${name}": it meets "${meets}"`)
  }
  if (!table.prop) throw new Error('the role of a body that names none, "prop", is missing')
  return table
}

const quoted = (names: readonly string[], quote: string) =>
  names.map((name) => `${quote}${name}${quote}`).join(', ')
const pascal = (name: string) => name[0].toUpperCase() + name.slice(1)

export function typescript(table: Table) {
  const rows = Object.entries(table).map(
    ([name, { drivers, meets }]) =>
      `  ${name}: { drivers: [${quoted(drivers, "'")}], meets: '${meets}' },`,
  )
  return `// ${HEAD}

export type RoleEntry = {
  /** ${pascal(ABOUT.drivers)}. */
  readonly drivers: readonly string[]
  /** ${pascal(ABOUT.meets)}. */
  readonly meets: 'all' | 'static'
}

export const ROLES = {
${rows.join('\n')}
} as const satisfies Record<string, RoleEntry>

export type Role = keyof typeof ROLES
`
}

export function cHeader(table: Table) {
  const names = Object.keys(table),
    most = Math.max(...Object.values(table).map(({ drivers }) => drivers.length))
  const rows = Object.entries(table).map(
    ([name, { drivers, meets }]) =>
      `    {"${name}", {${quoted(drivers, '"')}}, ${drivers.length}, ${meets === 'static'}},`,
  )
  return `// ${HEAD}
#pragma once

#include <cstdint>

namespace trillion {

enum class Role : uint32_t { ${names.map((name, k) => `${pascal(name)} = ${k}`).join(', ')} };

struct RoleEntry {
  const char *name;
  /// ${pascal(ABOUT.drivers)}; \`driverCount\` of them.
  const char *drivers[${most}];
  uint32_t driverCount;
  /// It collides with the static bodies alone.
  bool meetsStaticOnly;
};

/// Each role's entry, by \`Role\`.
constexpr RoleEntry ROLES[] = {
${rows.join('\n')}
};

}  // namespace trillion
`
}

export function rust(table: Table) {
  const names = Object.keys(table)
  const arms = (value: (role: Role, name: string) => string) =>
    Object.entries(table)
      .map(([name, role]) => `            Role::${pascal(name)} => ${value(role, name)},`)
      .join('\n')
  return `// ${HEAD}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Role {
${names.map((name) => `    ${pascal(name)},`).join('\n')}
}

impl Role {
    pub const ALL: [Role; ${names.length}] = [
${names.map((name) => `        Role::${pascal(name)},`).join('\n')}
    ];

    pub const fn name(self) -> &'static str {
        match self {
${arms((_, name) => `"${name}"`)}
        }
    }

    /// ${pascal(ABOUT.drivers)}.
    pub const fn drivers(self) -> &'static [&'static str] {
        match self {
${arms(({ drivers }) => `&[${quoted(drivers, '"')}]`)}
        }
    }

    /// Whether it collides with the static bodies alone.
    pub const fn meets_static_only(self) -> bool {
        match self {
${arms(({ meets }) => `${meets === 'static'}`)}
        }
    }
}
`
}

/** The printed files of the table `roles.json` holds. */
export function printedRoles() {
  const table = rolesFrom(readFileSync(new URL('roles.json', import.meta.url), 'utf8'))
  return new Map([
    [new URL('roles.h', import.meta.url), cHeader(table)],
    [new URL('roles.rs', import.meta.url), rust(table)],
    [new URL('../web/src/roles.ts', import.meta.url), typescript(table)],
  ])
}

if (import.meta.main) print(printedRoles())
