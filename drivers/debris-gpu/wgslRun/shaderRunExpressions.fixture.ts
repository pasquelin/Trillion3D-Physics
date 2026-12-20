// The WGSL expressions and their JavaScript (`shaderRun.fixture.ts`), the statements round them read
// by `Translator` (`shaderRunTranslator.fixture.ts`): every operator a call of `$b`, every swizzle of
// several components one of `$sw`; each expression's WGSL type followed
// (`shaderRunTypes.fixture.ts`), which names the operator.
import { SCALAR } from './shaderRunOperators.fixture.ts'
import {
  binaryType,
  callType,
  elementOf,
  literalType,
  memberOf,
  operatorName,
  type ProgramTypes,
  type Type,
} from './shaderRunTypes.fixture.ts'

/** An expression's JavaScript and its WGSL type ('' unknown). */
export interface Expression {
  readonly js: string
  readonly type: Type
}

const SWIZZLE = /^[xyzw]{1,4}$/
/** Each binary operator's precedence, the loosest first. */
export const BINARY: Record<string, number> = Object.fromEntries(
  ['||', '&&', '&', '== !=', '< > <= >=', '>>', '+ -', '* / %'].flatMap((ops, i) =>
    ops.split(' ').map((op) => [op, i + 1]),
  ),
)

/** WGSL tokens to JavaScript expressions, each with its WGSL type, the names' types read from the
 *  scopes a reader of statements opens and from the program's. */
export class ExpressionTranslator {
  private at = 0
  private readonly t: readonly string[]
  /** The program's names' types beyond the function's (`programTypes`). */
  protected readonly types: ProgramTypes
  /** The function's names' types, a block's own innermost. */
  protected readonly scopes: Map<string, Type>[] = [new Map()]
  constructor(t: readonly string[], types: ProgramTypes) {
    this.t = t
    this.types = types
  }
  peek = () => this.t[this.at]
  next = () => this.t[this.at++]
  eat(token: string) {
    if (this.next() !== token) throw new Error(`WGSL: ${token} expected at token ${this.at - 1}`)
  }
  private typeOfName(name: string): Type {
    if (name === 'true' || name === 'false') return 'bool'
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const type = this.scopes[i].get(name)
      if (type !== undefined) return type
    }
    return this.types.values.get(name) ?? ''
  }
  /** `op` on `left` and `right`, named by its result's type (`operatorName`): one the runner does not
   *  have, or whose sides' types it does not know, is refused. A `u32` is wrapped to 32 bits: the
   *  operators run in doubles, a sum past 2³² or a difference below zero too. */
  binary(op: string, left: Expression, right: Expression): Expression {
    const type = binaryType(op, left.type, right.type)
    if (op === '&&' || op === '||') return { js: `(${left.js}${op}${right.js})`, type }
    const name = operatorName(op, type)
    if (!(name in SCALAR))
      throw new Error(`WGSL: no ${op} of "${left.type}" and "${right.type}" at token ${this.at}`)
    const js = `$b("${name}",${left.js},${right.js})`
    return { js: type === 'u32' ? `(${js}>>>0)` : js, type }
  }
  expression(min = 1): Expression {
    let left = this.unary()
    for (let op = this.peek(); BINARY[op] >= min; op = this.peek()) {
      this.next()
      left = this.binary(op, left, this.expression(BINARY[op] + 1))
    }
    return left
  }
  private unary(): Expression {
    const token = this.peek()
    if (token !== '-' && token !== '!') return this.postfix(this.primary())
    this.next()
    const value = this.unary()
    if (token === '!') return { js: `(!${value.js})`, type: value.type }
    // A product: it flips the sign of a zero too, as WGSL's negation does, where `0 - x` gives 0.
    return this.binary('*', { js: '-1', type: 'f32' }, value)
  }
  private primary(): Expression {
    const token = this.next()
    if (token === '(') {
      const inner = this.expression()
      this.eat(')')
      return { js: `(${inner.js})`, type: inner.type }
    }
    if (/^\d/.test(token))
      return { js: String(Number(token.replace(/u$/i, ''))), type: literalType(token) }
    if (this.peek() !== '(') return { js: token, type: this.typeOfName(token) }
    this.next()
    const args: Expression[] = []
    while (this.peek() !== ')') {
      args.push(this.expression())
      if (this.peek() === ',') this.next()
    }
    this.next()
    const type = callType(
      token,
      args.map((arg) => arg.type),
      this.types,
    )
    return { js: `${token}(${args.map((arg) => arg.js)})`, type }
  }
  private postfix(value: Expression): Expression {
    for (;;) {
      if (this.peek() === '.') {
        this.next()
        const member = this.next(),
          type = memberOf(value.type, member, this.types)
        // One component is the array's element, read and assigned as one.
        const js = this.types.structs.has(value.type) || !SWIZZLE.test(member)
          ? `${value.js}.${member}`
          : member.length > 1
            ? `$sw(${value.js},"${member}")`
            : `${value.js}[${'xyzw'.indexOf(member)}]`
        value = { js, type }
      } else if (this.peek() === '[') {
        this.next()
        value = { js: `${value.js}[${this.expression().js}]`, type: elementOf(value.type) }
        this.eat(']')
      } else return value
    }
  }
}
