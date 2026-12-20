// Runs whole WGSL functions — vectors, swizzles, loops — in JavaScript, in 32 bits as a GPU's: the
// web engine's own test runner, cut to the forms the debris step is written in. The shipped text is
// parsed, not matched: an edit of the shader is what the test runs. A form this runner does not
// know is refused, by an error: it is added here with the program that needs it.
import { reachedFunctions } from './shaderFunctions.fixture.ts'
import { builtins } from './shaderRunBuiltins.fixture.ts'
import { Translator } from './shaderRunTranslator.fixture.ts'
import { tokens } from './shaderRunTokens.fixture.ts'
import { programTypes, structMakers } from './shaderRunTypes.fixture.ts'

/** A module's constant, or its private variable with an initial value. */
const NAMED = /^(const|var<private>) (\w+)(?::\w+)?=([^;]+);/gm

/** Each program's compiled run, by its text, the functions asked and the scope's names: a test that
 *  runs a program again — a fake device's every dispatch — calls it with its new scope values. */
const compiled = new Map<string, (scope: object) => unknown>()

/** The functions `names` of a shipped WGSL text, run in JavaScript: vectors as arrays, arithmetic by
 *  component, scalars broadcast, built-ins by `shaderRunBuiltins.fixture.ts`, a structure's
 *  constructor by its declaration, constants and private variables at the value the text gives them,
 *  bindings and private variables it gives none by `scope`. */
export function shaderRun<T>(source: string, names: string[], scope: object): T {
  const key = `${names.join(',')}\n${Object.keys(scope).join(',')}\n${source}`
  let run = compiled.get(key)
  if (!run) compiled.set(key, (run = compile(source, names, Object.keys(scope))))
  return run(scope) as T
}

function compile(source: string, names: string[], bound: string[]) {
  const types = programTypes(source),
    fixed = { ...builtins, ...structMakers(types) }
  const functions = reachedFunctions(source, names).map((text) =>
    new Translator(tokens(text), types).functionText(),
  )
  // A private variable is one the functions may write, its own at each run. A constant or a variable
  // names none that the text declares after it.
  const values = [...source.matchAll(NAMED)].map(
    ([, kind, name, value]) =>
      `${kind === 'const' ? 'const' : 'let'} ${name}=${new Translator(tokens(value), types).expression().js};`,
  )
  const body = `${values.join('')}${functions.join('\n')};return {${names}};`
  const run = new Function(...Object.keys(fixed), ...bound, body)
  const given = Object.values(fixed)
  // The scope's names are in the order of the compile's: they are in the key.
  return (scope: object): unknown => run(...given, ...Object.values(scope))
}
