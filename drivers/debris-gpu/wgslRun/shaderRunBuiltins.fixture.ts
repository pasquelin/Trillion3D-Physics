// The WGSL built-ins and operators `shaderRun` (`shaderRun.fixture.ts`) runs a shader with, in
// JavaScript double precision.
import { SCALAR } from './shaderRunOperators.fixture.ts'
import {
  constructors,
  float,
  int,
  type Scalar,
  type Value,
  type Vec,
} from './shaderRunConstructors.fixture.ts'

const LETTERS = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3 } as Record<string, number>

/** `f` applied component by component, scalars broadcast to the vectors' size: plain loops, so a
 *  kernel run as JavaScript makes one array a result and nothing a component. */
export const each =
  (f: (...parts: Scalar[]) => Scalar) =>
  (...args: Value[]): Value => {
    let size = -1
    for (const arg of args)
      if (Array.isArray(arg)) {
        size = arg.length
        break
      }
    if (size < 0) return f(...(args as Scalar[]))
    const out = new Array<Scalar>(size)
    const parts = new Array<Scalar>(args.length)
    for (let i = 0; i < size; i++) {
      for (let k = 0; k < args.length; k++) {
        const arg = args[k]
        parts[k] = Array.isArray(arg) ? (arg[i] as Scalar) : (arg as Scalar)
      }
      out[i] = f(...parts)
    }
    return out
  }

const n = (value: Scalar) => Number(value)

/** `v` rounded by `round`, a number or each of a vector's; a whole number a double holds exactly as
 *  it is where `whole` keeps it. */
export function roundedBy<T>(v: T, round: (x: number) => number, whole: boolean): T {
  if (typeof v === 'number') return (whole && Number.isSafeInteger(v) ? v : round(v)) as T
  return (Array.isArray(v) ? v.map((x) => roundedBy(x, round, whole)) : v) as T
}

/** A binary operator at the precision `round` gives a float, where one is given: a float operator's
 *  (`f`) operands and result rounded, an operator of unknown type's where they are no whole number, a
 *  word's (`u`, `i`) or an abstract integer's (`a`) never. */
function $b(op: string, a: Value, b: Value, round?: (x: number) => number): Value {
  const kind = op[op.length - 1]
  if (!round || kind === 'u' || kind === 'i' || kind === 'a') return operate(op, a, b)
  const whole = kind !== 'f'
  return roundedBy(
    operate(op, roundedBy(a, round, whole), roundedBy(b, round, whole)),
    round,
    whole,
  )
}

/** A binary operator, component by component. */
function operate(op: string, a: Value, b: Value): Value {
  const apply = SCALAR[op]
  // Two numbers, the most of what a kernel runs: no vector to broadcast.
  if (typeof a === 'number' && typeof b === 'number') return apply(a, b)
  const left = Array.isArray(a),
    right = Array.isArray(b)
  if (!left && !right) return apply(n(a as Scalar), n(b as Scalar))
  const size = ((left ? a : b) as Vec).length
  const out = new Array<number | boolean>(size)
  for (let i = 0; i < size; i++)
    out[i] = apply(
      n(left ? (a as Vec)[i] : (a as Scalar)),
      n(right ? (b as Vec)[i] : (b as Scalar)),
    )
  return out
}

/** A swizzle: one component, or a vector of several; on a structure, its member of that name. */
function $sw(value: Vec | Record<string, unknown>, name: string) {
  if (!Array.isArray(value)) return value[name]
  if (name.length === 1) return value[LETTERS[name]]
  const parts = new Array<number | boolean>(name.length)
  for (let i = 0; i < name.length; i++) parts[i] = value[LETTERS[name[i]]]
  return parts
}

/** The JavaScript text assigning `value` to the translated `target`: through `$set` where the
 *  target is a swizzle's one component, or a structure's member spelled as a swizzle of several
 *  (`s.rgb`: WGSL assigns no swizzle of several components, so such a target is a member), through
 *  its pointer's `set` where it is `*p`. */
export const assigned = (target: string, value: string) => {
  const part = /^\$sw\((.*),"(\w+)"\)$/.exec(target),
    pointer = /^\$deref\((.*)\)$/.exec(target)
  if (pointer) return `${pointer[1]}.set(${value})`
  return part ? `$set(${part[1]},"${part[2]}",${value})` : `${target}=${value}`
}

/** A copy of a value: a vector's or an array's elements, a structure's members. */
export const $cp = <T>(value: T): T => {
  // A scalar is its own copy: most of what a kernel assigns.
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) {
    // A vector's components are scalars, their own copies: no call for each.
    const out = new Array(value.length)
    for (let i = 0; i < value.length; i++) {
      const part = value[i]
      out[i] = typeof part !== 'object' || part === null ? part : $cp(part)
    }
    return out as T
  }
  return value.constructor === Object
    ? (Object.fromEntries(Object.entries(value).map(([k, v]) => [k, $cp(v)])) as T)
    : value
}

const numeric = (f: (...x: number[]) => number) => each((...x) => f(...x.map(n)))
/** WGSL's `round`: to the nearest whole number, a half to the even one (2.5 to 2, −1.5 to −2),
 *  where `Math.round` takes a half up. */
const roundHalfEven = (x: number) => {
  const up = Math.round(x)
  return up - x === 0.5 && up % 2 !== 0 ? up - 1 : up
}
const vec = (value: Value) => value as number[]

export const builtins = {
  $b,
  $sw,
  // WGSL's values are copies: what a name holds is never another name's.
  $cp,
  // A vector's one component (`step.x=1`, `c.a=0`), or a structure's member of that name.
  $set: (base: Vec | Record<string, unknown>, name: string, value: Value) => {
    if (Array.isArray(base)) base[LETTERS[name]] = value as Scalar
    else base[name] = value
  },
  countOneBits: each((x) => {
    let count = 0
    for (let v = n(x) >>> 0; v; v &= v - 1) count++
    return count
  }),
  countLeadingZeros: each((x) => Math.clz32(n(x))),
  // The lowest set bit's rank; all ones (-1 as `i32`) for zero.
  firstTrailingBit: each((x) => (n(x) ? 31 - Math.clz32(n(x) & -n(x)) : 0xffffffff)),
  // The highest bit's rank that differs from the sign, a negative `i32` read through its
  // complement; all ones for none (0, or an `i32` −1).
  firstLeadingBit: each((x) => {
    const v = n(x) < 0 ? ~n(x) : n(x)
    return v ? 31 - Math.clz32(v) : 0xffffffff
  }),
  // An integer result read as its type (`shaderRunExpressions.fixture`): an `i32` signed, a bit
  // search's all ones −1; a `u32` wrapped to 32 bits.
  $signed: each((x) => n(x) | 0),
  $unsigned: each((x) => n(x) >>> 0),
  array: (...values: unknown[]) => values.map($cp),
  ...constructors,
  f32: each(float),
  i32: each(int),
  u32: each((x) => int(x) >>> 0),
  min: numeric(Math.min),
  max: numeric(Math.max),
  clamp: numeric((x, lo, hi) => Math.min(Math.max(x, lo), hi)),
  saturate: numeric((x) => Math.min(Math.max(x, 0), 1)),
  abs: numeric(Math.abs),
  floor: numeric(Math.floor),
  fract: numeric((x) => x - Math.floor(x)),
  sign: numeric(Math.sign),
  ceil: numeric(Math.ceil),
  round: numeric(roundHalfEven),
  sin: numeric(Math.sin),
  cos: numeric(Math.cos),
  asin: numeric(Math.asin),
  acos: numeric(Math.acos),
  atan: numeric(Math.atan),
  tan: numeric(Math.tan),
  atan2: numeric(Math.atan2),
  sqrt: numeric(Math.sqrt),
  inverseSqrt: numeric((x) => 1 / Math.sqrt(x)),
  log: numeric(Math.log),
  log2: numeric(Math.log2),
  exp: numeric(Math.exp),
  exp2: numeric((x) => 2 ** x),
  pow: numeric((x, y) => x ** y),
  mix: numeric((a, b, t) => a + (b - a) * t),
  smoothstep: numeric((e0, e1, x) => {
    const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1)
    return t * t * (3 - 2 * t)
  }),
  select: each((no, yes, when) => (when ? yes : no)),
  all: (v: Value) => (Array.isArray(v) ? v.every(Boolean) : !!v),
  any: (v: Value) => (Array.isArray(v) ? v.some(Boolean) : !!v),
  dot: (a: Value, b: Value) => vec(a).reduce((sum, x, i) => sum + x * vec(b)[i], 0),
  length: (v: Value) => (Array.isArray(v) ? Math.hypot(...vec(v)) : Math.abs(n(v as Scalar))),
  cross: (a: Value, b: Value) => {
    const [x, y, z] = vec(a),
      [u, v, w] = vec(b)
    return [y * w - z * v, z * u - x * w, x * v - y * u]
  },
  normalize: (v: Value) => vec(v).map((x) => x / Math.hypot(...vec(v))),
}
