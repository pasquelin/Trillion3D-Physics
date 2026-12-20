// The WGSL functions, blocks and statements and their JavaScript (`shaderRun.fixture.ts`), their
// expressions read by `ExpressionTranslator` (`shaderRunExpressions.fixture.ts`).
import { BINARY, type Expression, ExpressionTranslator } from './shaderRunExpressions.fixture.ts'
import { type Type, zeroOf } from './shaderRunTypes.fixture.ts'

/** The step of `x++` and `x--`, whose `x` is a word. */
const ONE: Expression = { js: '1', type: 'u32' }

export class Translator extends ExpressionTranslator {
  // Not named `declare`: the loader that strips the types reads that word after `private` as a
  // modifier and refuses the module.
  private define(name: string, type: Type) {
    this.scopes[this.scopes.length - 1].set(name, type)
  }
  functionText() {
    this.eat('fn')
    const name = this.next(),
      params: string[] = []
    this.eat('(')
    while (this.peek() !== ')') {
      // An attribute, `@name(…)`.
      if (this.peek() === '@') while (this.next() !== ')');
      const param = this.next()
      params.push(param)
      this.eat(':')
      this.define(param, this.next())
      if (this.peek() === ',') this.next()
    }
    while (this.peek() !== '{') this.next()
    return `function ${name}(${params})${this.block()}`
  }
  private block(): string {
    this.eat('{')
    this.scopes.push(new Map())
    let body = ''
    while (this.peek() !== '}') body += this.statement()
    this.next()
    this.scopes.pop()
    return `{${body}}`
  }
  private statement(): string {
    const token = this.peek()
    if (token === 'return') {
      this.next()
      const value = this.peek() === ';' ? '' : this.expression().js
      this.eat(';')
      return `return ${value};`
    }
    if (token === 'if') {
      this.next()
      let text = `if(${this.expression().js})${this.block()}`
      if (this.peek() === 'else') {
        this.next()
        text += `else ${this.peek() === 'if' ? this.statement() : this.block()}`
      }
      return text
    }
    if (token === 'while') return (this.next(), `while(${this.expression().js})${this.block()}`)
    if (token === 'for') {
      this.next()
      this.eat('(')
      // The loop's variable is the loop's own.
      this.scopes.push(new Map())
      const init = this.simple(';'),
        test = this.expression().js
      this.eat(';')
      const text = `for(${init};${test};${this.simple(')')})${this.block()}`
      this.scopes.pop()
      return text
    }
    return `${this.simple(';')};`
  }
  /** A declaration, an assignment, an increment, a call, a `break` or a `continue`, up to `end`,
   *  which it consumes. */
  private simple(end: string) {
    let text: string
    if (this.peek() === 'let' || this.peek() === 'var') {
      this.next()
      const name = this.next()
      if (this.peek() === ':') {
        this.next()
        let type = ''
        while (this.peek() !== end) type += this.next()
        text = `let ${name}=${zeroOf(type, this.types)}`
        this.define(name, type)
      } else {
        this.eat('=')
        const value = this.expression()
        text = `let ${name}=$cp(${value.js})`
        this.define(name, value.type)
      }
    } else {
      const target = this.expression(),
        op = this.peek()
      text = target.js
      if (op === '=') text += (this.next(), `=$cp(${this.expression().js})`)
      else if (op === '++' || op === '--')
        text += (this.next(), `=${this.binary(op[0], target, ONE).js}`)
      else if (op[1] === '=' && op[0] in BINARY)
        text += (this.next(), `=${this.binary(op[0], target, this.expression()).js}`)
    }
    this.eat(end)
    return text
  }
}
