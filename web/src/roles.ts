// Printed from core/roles.json by core/printRoles.ts: edit the table, never this file.

export type RoleEntry = {
  /** The drivers that can run it, the preferred one first. */
  readonly drivers: readonly string[]
  /** What it collides with: every body, or the static ones alone. */
  readonly meets: 'all' | 'static'
}

export const ROLES = {
  prop: { drivers: ['jolt'], meets: 'all' },
  character: { drivers: ['jolt'], meets: 'all' },
  ragdoll: { drivers: ['jolt'], meets: 'all' },
  vehicle: { drivers: ['jolt'], meets: 'all' },
  wall: { drivers: ['jolt'], meets: 'all' },
  cloth: { drivers: ['jolt'], meets: 'all' },
  hair: { drivers: ['jolt'], meets: 'all' },
  crowd: { drivers: ['jolt'], meets: 'all' },
  debris: { drivers: ['debris-gpu', 'jolt'], meets: 'static' },
} as const satisfies Record<string, RoleEntry>

export type Role = keyof typeof ROLES
