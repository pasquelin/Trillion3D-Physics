import { ROLES, type RoleEntry } from './roles.ts'

/** The driver of a body of `role`: the first its role prefers among `host`, the names of those
 *  ready to take it; none when no one is. */
export const route = (
  role: string,
  host: readonly string[],
  roles: Readonly<Record<string, RoleEntry>> = ROLES,
) => roles[role].drivers.find((name) => host.includes(name))

/** A body of a role that no driver of the host serves. */
export class UnservedRoleError extends Error {
  override name = 'UnservedRoleError'
  readonly role: string
  /** Each driver of the role, and why it does not take the body. */
  readonly drivers: Readonly<Record<string, string>>
  constructor(role: string, drivers: Readonly<Record<string, string>>) {
    const why = Object.entries(drivers).map(([name, reason]) => `${name}: ${reason}`)
    super(`No driver serves this "${role}" body. ${why.join('. ')}.`)
    this.role = role
    this.drivers = drivers
  }
}
