/** The text of the function whose header starts at `at` in `source`: from it to its closing brace,
 *  the braces counted from its opening one; to the end of `source` where none closes it. */
function functionAt(source: string, at: number) {
  let depth = 0,
    end = source.indexOf('{', at)
  do depth += source[end] === '{' ? 1 : source[end] === '}' ? -1 : 0
  while (depth && ++end < source.length)
  return source.slice(at, end + 1)
}

/** The text of each of the functions `names` and of every function of `source` they call, through
 *  each other: a test names only the entries it runs, never the call graph under them. */
export function reachedFunctions(source: string, names: readonly string[]) {
  const declared = new Map(
    [...source.matchAll(/\bfn (\w+)\(/g)].map((header): [string, string] => [
      header[1],
      functionAt(source, header.index),
    ]),
  )
  const reached = new Map<string, string>()
  const pending = [...names]
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (reached.has(name)) continue
    const text = declared.get(name)
    if (text === undefined) throw new Error(`no function ${name}`)
    reached.set(name, text)
    for (const [, called] of text.matchAll(/\b(\w+)\(/g)) if (declared.has(called)) pending.push(called)
  }
  return [...reached.values()]
}
