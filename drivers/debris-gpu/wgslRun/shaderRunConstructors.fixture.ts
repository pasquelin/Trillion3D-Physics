// The WGSL vector constructors `shaderRun` (`shaderRun.fixture.ts`) runs a shader with,
// and the scalar conversions they make their components with, in JavaScript double precision.

/** A vector: its components. A boolean vector holds booleans. */
export type Vec = Array<number | boolean>
export type Value = number | boolean | Vec
export type Scalar = number | boolean

/** A vector constructor: its arguments flattened, one scalar splat to `size`, none the zero. */
export const vector =
  (size: number, convert: (x: Scalar) => number) =>
  (...args: Value[]) => {
    const flat: number[] = args.length ? [] : [convert(0)]
    for (const arg of args as Array<Scalar | Vec>)
      if (Array.isArray(arg)) for (const part of arg) flat.push(convert(part))
      else flat.push(convert(arg))
    return flat.length === 1 ? new Array<number>(size).fill(flat[0]) : flat
  }
export const float = (x: Scalar) => Number(x)
export const int = (x: Scalar) => Math.trunc(Number(x))

/** Each vector constructor the runner builds, by its name. */
export const constructors = {
  vec2f: vector(2, float),
  vec3f: vector(3, float),
  vec4f: vector(4, float),
  vec2i: vector(2, int),
  vec3i: vector(3, int),
  vec4i: vector(4, int),
  vec2u: vector(2, (x) => int(x) >>> 0),
  vec3u: vector(3, (x) => int(x) >>> 0),
  vec4u: vector(4, (x) => int(x) >>> 0),
  vec2b: vector(2, (x) => Number(Boolean(x))),
  vec3b: vector(3, (x) => Number(Boolean(x))),
  vec4b: vector(4, (x) => Number(Boolean(x))),
}
