// The WGSL built-ins and operators `shaderRun` (`shaderRun.fixture.ts`) runs a shader with, in
// IEEE-754 binary32, the precision of a GPU. What it rounds:
//  - every float operator (`+f`, `-f`, `*f`, `/f`), its operands and its result, once each, as a GPU
//    that neither fuses nor reassociates would; a `u32`'s never: it is exact on 32 bits;
//  - the vector constructors, `f32`, `dot`, `cross`, `length` and `normalize`, each step;
//  - the results of `sqrt`, `abs`, `sign`, `max` and `clamp`, a whole number kept exact: `max` of two
//    words is a word.
// `min` and `select` answer one of their arguments as it is.
import { SCALAR } from './shaderRunOperators.fixture.ts'

type Vec = number[]
type Value = number | Vec

/** `x` in binary32, a whole number a double holds exactly as it is. */
const single = (x: number) => (Number.isSafeInteger(x) ? x : Math.fround(x))

/** `f` applied component by component, scalars broadcast to the vectors' size: plain loops, so a
 *  kernel run as JavaScript makes one array a result and nothing a component. */
const each =
  (f: (...parts: number[]) => number) =>
  (...args: Value[]): Value => {
    let size = -1
    for (const arg of args)
      if (Array.isArray(arg)) {
        size = arg.length
        break
      }
    if (size < 0) return f(...(args as number[]))
    const out = new Array<number>(size),
      parts = new Array<number>(args.length)
    for (let i = 0; i < size; i++) {
      for (let k = 0; k < args.length; k++) {
        const arg = args[k]
        parts[k] = Array.isArray(arg) ? arg[i] : arg
      }
      out[i] = f(...parts)
    }
    return out
  }
/** `each`, every result rounded. */
const eachRounded = (f: (...x: number[]) => number) => each((...x) => single(f(...x)))

/** A binary operator (`SCALAR`), component by component: a float one's operands and result rounded, a
 *  word's never, a comparison's or a bitwise one's operands where they are no whole number. */
function $b(op: string, a: Value, b: Value) {
  const apply = SCALAR[op],
    kind = op[op.length - 1]
  const round = kind === 'f' ? Math.fround : kind === 'u' ? undefined : single
  const one = (x: number, y: number) => {
    if (!round) return apply(x, y)
    const result = apply(round(x), round(y))
    return typeof result === 'number' ? round(result) : result
  }
  const left = Array.isArray(a),
    right = Array.isArray(b)
  if (!left && !right) return one(a, b)
  const size = left ? a.length : (b as Vec).length
  const out = new Array<number | boolean>(size)
  for (let i = 0; i < size; i++) out[i] = one(left ? a[i] : a, right ? b[i] : b)
  return out
}

const LETTERS: Record<string, number> = { x: 0, y: 1, z: 2, w: 3 }
/** A swizzle of several components. */
function $sw(value: Vec, name: string) {
  const parts = new Array<number>(name.length)
  for (let i = 0; i < name.length; i++) parts[i] = value[LETTERS[name[i]]]
  return parts
}

/** A copy of a value: a vector's or an array's elements, a structure's members. */
export const $cp = <T>(value: T): T => {
  // A scalar is its own copy: most of what a kernel assigns.
  if (typeof value !== 'object' || value === null) return value
  if (!Array.isArray(value))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, $cp(v)])) as T
  // A vector's components are scalars, their own copies: no call for each.
  const out = new Array(value.length)
  for (let i = 0; i < value.length; i++) {
    const part = value[i]
    out[i] = typeof part !== 'object' || part === null ? part : $cp(part)
  }
  return out as T
}

/** A vector constructor: its arguments flattened, one scalar splat to `size`. */
const vector =
  (size: number) =>
  (...args: Value[]) => {
    const flat: number[] = []
    for (const arg of args)
      if (Array.isArray(arg)) for (const part of arg) flat.push(Math.fround(part))
      else flat.push(Math.fround(arg))
    return flat.length === 1 ? new Array<number>(size).fill(flat[0]) : flat
  }

const dot = (a: Vec, b: Vec) =>
  a.reduce(
    (sum, x, i) => (i ? Math.fround(sum + Math.fround(x * b[i])) : Math.fround(x * b[0])),
    0,
  )

/** Every product and difference rounded, in the shader's order. */
function cross(a: Vec, b: Vec) {
  const minus = (i: number, j: number) =>
    Math.fround(Math.fround(a[i] * b[j]) - Math.fround(a[j] * b[i]))
  return [minus(1, 2), minus(2, 0), minus(0, 1)]
}

function normalize(v: Vec) {
  const r = Math.fround(1 / Math.sqrt(dot(v, v)))
  return v.map((x) => Math.fround(x * r))
}

export const builtins = {
  $b,
  $sw,
  // WGSL's values are copies: what a name holds is never another name's.
  $cp,
  vec2f: vector(2),
  vec3f: vector(3),
  vec4f: vector(4),
  // A conversion to `f32` is a float whatever it converts: a word past 2²⁴ rounds.
  f32: Math.fround,
  u32: (x: number) => x >>> 0,
  min: each(Math.min),
  max: eachRounded(Math.max),
  clamp: eachRounded((x, lo, hi) => Math.min(Math.max(x, lo), hi)),
  abs: eachRounded(Math.abs),
  sign: eachRounded(Math.sign),
  sqrt: eachRounded(Math.sqrt),
  select: <T>(no: T, yes: T, when: boolean) => (when ? yes : no),
  all: (v: boolean[]) => v.every(Boolean),
  dot,
  cross,
  length: (v: Vec) => Math.fround(Math.sqrt(dot(v, v))),
  normalize,
}
