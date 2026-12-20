// The WGSL types `shaderRun` (`shaderRun.fixture.ts`) follows through an expression, from the text's
// own declarations — a function's parameters and returns, a local's value, a module's values and
// bindings, a structure's members, a literal's form —: by them an operator of floats rounds and one
// of words does not. And what a structure's declaration gives: its constructor, its zero.
import { $cp } from './shaderRunBuiltins.fixture.ts'

/**
 * A type as the program writes it, always in its short form: `u32`, `f32`, `bool`, `vec3f`,
 * `array<T,N>`, `array<T>`, a structure's name; '' unknown, as a whole number with no suffix is.
 */
export type Type = string

/** The types of a program's names beyond a function's own. */
export interface ProgramTypes {
  /** A module's value's or binding's, by name. */
  readonly values: ReadonlyMap<string, Type>
  /** What each function that returns a value returns. */
  readonly returns: ReadonlyMap<string, Type>
  /** Each structure's members, in their order. */
  readonly structs: ReadonlyMap<string, ReadonlyMap<string, Type>>
}

const LETTER: Record<string, string> = { f32: 'f', u32: 'u', bool: 'b' }
const SCALAR_OF: Record<string, Type> = { f: 'f32', u: 'u32', b: 'bool' }
const VECTOR = /^vec([234])([fub])$/

/** A type's kind of component: `f`, `u` or `b`; '' for another. */
const kindOf = (type: Type) => LETTER[type] ?? VECTOR.exec(type)?.[2] ?? ''

/** A literal's type: a `u32` by its suffix, an `f32` by its point or its exponent. */
export function literalType(token: string): Type {
  if (/^(?:0x[\da-f]+|\d+)u$/i.test(token)) return 'u32'
  return /^\d+(?:\.\d*)?(?:e[+-]?\d+)?$/i.test(token) && /[.e]/i.test(token) ? 'f32' : ''
}

/** The type of a binary operator's result on `a` and `b`: a comparison's booleans; a shift's its
 *  left side's; otherwise the kind of either side, of a vector's shape where either is one. */
export function binaryType(op: string, a: Type, b: Type): Type {
  const size = VECTOR.exec(a)?.[1] ?? VECTOR.exec(b)?.[1]
  if (['<', '>', '<=', '>=', '==', '!=', '&&', '||'].includes(op))
    return size ? `vec${size}b` : 'bool'
  if (op === '>>') return a
  const kind = kindOf(a) || kindOf(b)
  if (!kind) return ''
  return size ? `vec${size}${kind}` : SCALAR_OF[kind]
}

/** The name `SCALAR` holds the operator `op` of a result of `type` by: an arithmetic one's has the
 *  type's suffix, none where the runner has no arithmetic of that type. */
export function operatorName(op: string, type: Type) {
  if (!'+-*/%'.includes(op)) return op
  if (type === 'u32') return `${op}u`
  return kindOf(type) === 'f' ? `${op}f` : op
}

/** What indexing a value of `type` gives: an array's element, a vector's component. */
export function elementOf(type: Type): Type {
  const array = /^array<(.*?)(?:,\d+)?>$/.exec(type)
  return array ? array[1] : (SCALAR_OF[VECTOR.exec(type)?.[2] ?? ''] ?? '')
}

/** The type of `type`'s member `name`: a structure's member's, or a vector's swizzle. */
export function memberOf(type: Type, name: string, types: ProgramTypes): Type {
  const own = types.structs.get(type)
  if (own) return own.get(name) ?? ''
  const kind = VECTOR.exec(type)?.[2]
  if (!kind) return ''
  return name.length === 1 ? SCALAR_OF[kind] : `vec${name.length}${kind}`
}

/** The type of the call of `name` on arguments of `args`' types: a constructor's or a conversion's
 *  own name, a function's return, a built-in's — its arguments' where it has no result of its own. */
export function callType(name: string, args: readonly Type[], types: ProgramTypes): Type {
  if (kindOf(name) || types.structs.has(name)) return name
  const returned = types.returns.get(name)
  if (returned !== undefined) return returned
  if (name === 'dot' || name === 'length') return 'f32'
  if (name === 'all') return 'bool'
  return args.find(Boolean) ?? ''
}

/** The types of `text`'s names beyond a function's own, its comments left out. */
export function programTypes(text: string): ProgramTypes {
  const source = text.replace(/\/\/[^\n]*/g, '')
  const structs = new Map<string, Map<string, Type>>()
  for (const [, name, body] of source.matchAll(/\bstruct (\w+)\{([^}]*)\}/g)) {
    const members = new Map<string, Type>()
    for (const [, key, type] of body.matchAll(/(\w+):([^,]+)/g)) members.set(key, type)
    structs.set(name, members)
  }
  const values = new Map<string, Type>()
  const declared = /\b(?:const|var<[^>]*>) (\w+)(?::([^=;]+))?(?:=([^;]+))?;/g
  for (const [, name, type, value] of source.matchAll(declared))
    values.set(name, type ?? literalType(value))
  const returns = new Map<string, Type>()
  for (const [, name, type] of source.matchAll(/\bfn (\w+)\([^{]*\)->(\w+)\{/g)) returns.set(name, type)
  return { structs, values, returns }
}

/** Each structure's constructor, by name: its arguments, copied, as its members in their order. */
export function structMakers({ structs }: ProgramTypes) {
  return Object.fromEntries(
    [...structs].map(([name, members]) => {
      const keys = [...members.keys()]
      return [
        name,
        (...values: unknown[]) => Object.fromEntries(keys.map((key, k) => [key, $cp(values[k])])),
      ]
    }),
  )
}

/** WGSL's zero of a type declared with no value (`var c:array<vec3f,3>;`), as JavaScript. */
export function zeroOf(type: Type, types: ProgramTypes): string {
  const array = /^array<(.*),(\d+)>$/.exec(type)
  if (array) return `Array.from({length:${array[2]}},()=>${zeroOf(array[1], types)})`
  const members = types.structs.get(type)
  if (members) return `({${[...members].map(([key, of]) => `${key}:${zeroOf(of, types)}`)}})`
  const size = VECTOR.exec(type)?.[1]
  if (size) return `[${new Array(Number(size)).fill(0)}]`
  if (type === 'u32' || type === 'f32') return '0'
  throw new Error(`${type}: a type the runner has no zero of`)
}
