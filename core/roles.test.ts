// The table of roles: what it must hold, and the files printed from it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { staleOf } from './printed.ts'
import { printedRoles, rolesFrom } from './printRoles.ts'

test('the printed files hold the table as it is', () => {
  assert.deepEqual(staleOf(printedRoles()), [])
})

test('a file that differs from the table, or is missing, is stale', () => {
  const folder = mkdtempSync(join(tmpdir(), 'roles-'))
  try {
    const at = (name: string) => pathToFileURL(join(folder, name))
    writeFileSync(at('same'), 'a\r\nb\n')
    writeFileSync(at('other'), 'c\n')
    const files = new Map(['same', 'other', 'missing'].map((name) => [at(name), 'a\nb\n']))
    assert.deepEqual(staleOf(files), [join(folder, 'other'), join(folder, 'missing')])
  } finally {
    rmSync(folder, { recursive: true })
  }
})

test('a table without a default role, or with a role no driver serves, is refused', () => {
  const entry = { drivers: ['jolt'], meets: 'all' }
  const read = (table: object) => () => rolesFrom(JSON.stringify(table))
  assert.throws(read({ debris: entry }), /"prop", is missing/)
  assert.throws(read({ prop: { ...entry, drivers: [] } }), /its drivers are none/)
  assert.throws(read({ prop: { ...entry, drivers: ['a', 'a'] } }), /named twice/)
  assert.throws(read({ prop: { ...entry, meets: 'some' } }), /it meets "some"/)
})
