// The checks of what a game gives: each answers the value, or throws an error that names it.

/** `values`, copied, refused when they are not `count` finite numbers. */
export function numbers(what: string, values: ArrayLike<number>, count: number) {
  const out = Array.from(values)
  if (out.length !== count || !out.every(Number.isFinite))
    throw new RangeError(`${what} is not ${count} finite numbers`)
  return out
}

/** `value`, refused when it is no finite number from `least`, or is `least` itself where `above`. */
export function from(what: string, value: number, least: number, above = false) {
  if (!Number.isFinite(value) || value < least || (above && value === least))
    throw new RangeError(`${what} is ${value}, not a number ${above ? 'above' : 'from'} ${least}`)
  return value
}

/** A vector or a quaternion at a length of 1, refused when it is all zeros. */
export function unit(what: string, values: ArrayLike<number>, count: number) {
  const out = numbers(what, values, count),
    length = Math.hypot(...out)
  if (!(length > 0)) throw new RangeError(`${what} is all zeros`)
  return out.map((value) => value / length)
}
