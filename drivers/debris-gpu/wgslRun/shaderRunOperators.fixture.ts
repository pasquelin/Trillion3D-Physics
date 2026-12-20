/** Each binary operator's result on two scalars, which `$b` (`shaderRunBuiltins.fixture.ts`) applies
 *  component by component. An arithmetic operator is named by its result's type: `f` a float's, `u` a
 *  `u32`'s, which the translator wraps to 32 bits (`shaderRunExpressions.fixture.ts`). */
export const SCALAR: Record<string, (a: number, b: number) => number | boolean> = {
  '+f': (a, b) => a + b,
  '-f': (a, b) => a - b,
  '*f': (a, b) => a * b,
  '/f': (a, b) => a / b,
  '+u': (a, b) => a + b,
  '-u': (a, b) => a - b,
  // WGSL's remainder by zero is zero.
  '%u': (a, b) => (b === 0 ? 0 : a % b),
  '<': (a, b) => a < b,
  '>': (a, b) => a > b,
  '<=': (a, b) => a <= b,
  '>=': (a, b) => a >= b,
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
  '>>': (a, b) => a >>> b,
  '&': (a, b) => a & b,
}
