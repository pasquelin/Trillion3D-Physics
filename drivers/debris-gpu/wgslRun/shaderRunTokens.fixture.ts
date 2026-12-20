// The WGSL tokens `shaderRun` (`shaderRun.fixture.ts`) translates: numbers, names and operators, the
// blanks and the line comments skipped.

/** A token, or what it skips. */
const TOKEN =
  /\s+|\/\/[^\n]*|((?:0x[\da-f]+|\d+\.?\d*(?:e[+-]?\d+)?)u?|[A-Za-z_]\w*|&&|\|\||<=|>=|==|!=|>>|\+\+|--|[-+]=|->|[-+*/%<>=!&(){}[\];,.:@])/iy

export function tokens(text: string) {
  const out: string[] = []
  for (let at = 0; at < text.length; at = TOKEN.lastIndex) {
    TOKEN.lastIndex = at
    const match = TOKEN.exec(text)
    if (!match) throw new Error(`WGSL token at ${text.slice(at)}`)
    if (match[1]) out.push(match[1])
  }
  return out
}
