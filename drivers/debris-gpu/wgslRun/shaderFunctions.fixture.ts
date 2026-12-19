/** The text of the function whose header starts at `at` in `source`: from it to its closing brace,
 *  the braces counted from its opening one; to the end of `source` where none closes it. */
function functionAt(source: string, at: number) {
  let depth = 0,
    end = source.indexOf('{', at)
  do depth += source[end] === '{' ? 1 : source[end] === '}' ? -1 : 0
  while (depth && ++end < source.length)
  return source.slice(at, end + 1)
}

/** The text of the functions `names` in a shader: each from its header to its closing brace. */
const functionsOf = (source: string, names: string[]) =>
  names
    .map((name) => {
      const header = new RegExp(`fn ${name}\\(`).exec(source)
      if (!header) throw new Error(`no function ${name}`)
      return functionAt(source, header.index)
    })
    .join('\n')

/** The text of the functions `names` and of every function of `source` they call, through each
 *  other, but those `bound` already defines: a test names only the entries it runs, never the
 *  call graph under them. */
export function reachedFunctions(source: string, names: string[], bound: object) {
  const declared = new Set([...source.matchAll(/\bfn (\w+)\(/g)].map((match) => match[1]))
  const reached = [...new Set(names)]
  for (let i = 0; i < reached.length; i++)
    for (const [, called] of functionsOf(source, [reached[i]]).matchAll(/\b(\w+)\(/g))
      if (declared.has(called) && !(called in bound) && !reached.includes(called))
        reached.push(called)
  return functionsOf(source, reached)
}
