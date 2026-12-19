/**
 * Runs of units in a buffer: each taken at the first hole that holds it, else at the end. A run given
 * back joins the holes it touches, so nothing is moved and the end comes down again.
 */
export function createRanges() {
  /** From the lowest, none touching another, none at the end. */
  let holes: { first: number; count: number }[] = []
  let end = 0
  return {
    /** Units from the start to past the last one taken. */
    end: () => end,
    take(count: number) {
      const hole = holes.find((one) => one.count >= count)
      if (!hole) return (end += count) - count
      const { first } = hole
      hole.first += count
      hole.count -= count
      if (!hole.count) holes = holes.filter((one) => one !== hole)
      return first
    },
    give(first: number, count: number) {
      const at = holes.findIndex((one) => one.first > first),
        next = at < 0 ? holes.length : at
      holes.splice(next, 0, { first, count })
      for (const k of [next, next - 1]) {
        const [one, after] = [holes[k], holes[k + 1]]
        if (!one || !after || one.first + one.count !== after.first) continue
        one.count += after.count
        holes.splice(k + 1, 1)
      }
      const last = holes[holes.length - 1]
      if (last.first + last.count !== end) return
      end = last.first
      holes.pop()
    },
  }
}
