// The word layouts of the web package against `layout.h`, the header the module is built from.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as layout from '../src/jolt/layout.ts'

const header = readFileSync(new URL('../../drivers/jolt/world/layout.h', import.meta.url), 'utf8')
const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()
/** The values of `enum name`, by their names. */
function enumOf(name: string) {
  const body = new RegExp(`enum ${name} : uint32_t \\{([^}]*)\\}`).exec(header)
  assert.ok(body, `layout.h has no enum ${name}`)
  return Object.fromEntries(
    [...body[1].matchAll(/(\w+) = (\d+)/g)].map(([, key, value]) => [key, Number(value)]),
  )
}
const named = (prefix: string, values: Readonly<Record<string, number>>) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [prefix + snake(key), value]))
const constant = (name: string) =>
  Number(new RegExp(`constexpr uint32_t ${name} = (\\d+)u?;`).exec(header)?.[1])

test('the tables of numbers are those of layout.h', () => {
  for (const [name, values] of [
    ['Op', layout.OP],
    ['ShapeKind', layout.SHAPE],
    ['Flag', layout.FLAG],
    ['JointKind', layout.JOINT],
  ] as const) {
    const own = Object.entries(values).map(([key, value]) => [snake(key), value])
    assert.deepEqual(Object.fromEntries(own), enumOf(name))
  }
  for (const [name, prefix, values] of [
    ['FilterBit', 'FILTER_', layout.FILTER_BIT],
    ['CastStop', 'CAST_STOP_', layout.CAST_STOP],
    ['OverlapMode', 'OVERLAP_', layout.OVERLAP],
    ['MotorMode', 'MOTOR_', layout.MOTOR],
    ['EventType', 'EVENT_', layout.EVENT],
  ] as const) {
    assert.deepEqual(named(prefix, values), enumOf(name))
  }
  assert.deepEqual(
    Object.fromEntries(layout.MODULE_ERROR.map((name, k) => [name, k])),
    enumOf('Error'),
  )
})

test('the digest and the record sizes are those of layout.h', () => {
  const own = {
    ...{ LAYOUT_DIGEST: layout.LAYOUT_DIGEST, ADD_WORDS: layout.ADD_WORDS },
    ...{ POSE_WORDS: layout.POSE_WORDS, EVENT_WORDS: layout.EVENT_WORDS },
    ...{ INDEX_MASK: layout.BODY_INDEX, REMOVE_WAKES: layout.REMOVE_WAKES },
    ...{ ASLEEP_BIT: layout.ASLEEP_BIT, MISS: layout.NO_INDEX, PART_WORDS: layout.PART_WORDS },
    ...{ FILTER_WORDS: layout.FILTER_WORDS, MAX_FILTERS: layout.MAX_FILTERS },
    ...{ CAST_WORDS: layout.CAST_WORDS, HIT_WORDS: layout.HIT_WORDS },
    ...{ OVERLAP_WORDS: layout.OVERLAP_WORDS, OVERLAP_HIT_WORDS: layout.OVERLAP_HIT_WORDS },
    ...{ JOINT_WORDS: layout.JOINT_WORDS, HEIGHT_FIELD_HOLE: layout.HEIGHT_FIELD_HOLE },
    ...named('CAST_AT_', layout.CAST_AT),
    ...named('OVERLAP_AT_', layout.OVERLAP_AT),
  }
  for (const [name, value] of Object.entries(own)) assert.equal(value, constant(name), name)
})
