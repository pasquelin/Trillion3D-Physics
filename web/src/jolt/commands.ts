import type { Body, Shape } from '../body.ts'
import {
  ADD_WORDS,
  BUILT_IN_FILTER,
  FLAG,
  HEIGHT_FIELD_HOLE,
  MOTION,
  OP,
  REMOVE_WAKES,
  SHAPE,
} from './layout.ts'

/** A shape as ADD carries it: its kind, its three sizes, then its vertices and its data words. */
type ShapeWords = {
  kind: number
  size: ArrayLike<number>
  vertices?: ArrayLike<number>
  data?: ArrayLike<number>
}

/** A height field's data words: its counts, one material of the body's own matter, its heights, then
 *  its quads' material ranks. */
function fieldWords({ samples, scale, heights, holes }: Extract<Shape, { type: 'heightField' }>) {
  const data = new Uint32Array(4 + samples ** 2 + (samples - 1) ** 2),
    floats = new Float32Array(data.buffer)
  data.set([samples, 1])
  floats.set([NaN, NaN], 2)
  floats.set(heights, 4)
  holes &&
    data.set(
      Array.from(holes, (hole) => (hole ? HEIGHT_FIELD_HOLE : 0)),
      4 + samples ** 2,
    )
  return { kind: SHAPE.heightField, size: scale, data }
}

function shapeWords(shape: Shape): ShapeWords {
  switch (shape.type) {
    case 'box':
      return { kind: SHAPE.box, size: shape.halfExtents }
    case 'sphere':
      return { kind: SHAPE.sphere, size: [shape.radius, 0, 0] }
    case 'capsule':
      return { kind: SHAPE.capsule, size: [shape.halfHeight, shape.radius, 0] }
    case 'mesh': {
      const { positions: vertices, indices: data } = shape
      return { kind: SHAPE.triangles, size: [0, 0, 0], vertices, data }
    }
    case 'heightField':
      return fieldWords(shape)
  }
}

/** A growable buffer of command words: a step's are written here, then run by the module at once. */
export class CommandWriter {
  private words = new Uint32Array(1024)
  private floats = new Float32Array(this.words.buffer)
  /** Words written since the last `take`. */
  length = 0

  private reserve(count: number) {
    const needed = this.length + count
    if (needed <= this.words.length) return
    const grown = new Uint32Array(Math.max(needed, 2 * this.words.length))
    grown.set(this.words.subarray(0, this.length))
    this.words = grown
    this.floats = new Float32Array(grown.buffer)
  }
  /** Any command: whole words, then floats, then bytes padded with zeros to whole words. */
  put(words: ArrayLike<number>, floats: ArrayLike<number> = [], bytes?: Uint8Array) {
    const padded = Math.ceil((bytes?.length ?? 0) / 4)
    this.reserve(words.length + floats.length + padded)
    this.words.set(words, this.length)
    this.length += words.length
    this.floats.set(floats, this.length)
    this.length += floats.length
    if (!bytes?.length) return
    this.words[this.length + padded - 1] = 0
    new Uint8Array(this.words.buffer).set(bytes, 4 * this.length)
    this.length += padded
  }
  /** Creates `body` under the engine id `id`. */
  add(id: number, body: Body) {
    const { kind, size, vertices = [], data = [] } = shapeWords(body.shape),
      still = body.motion === 'static',
      debris = body.meets === 'static'
    const filter = still ? 'static' : debris ? 'decorative' : 'moving'
    const flags =
      (debris ? FLAG.decorative : 0) |
      (body.continuous ? FLAG.ccd : 0) |
      (body.asleep ? FLAG.asleep : 0)
    this.reserve(ADD_WORDS + vertices.length + data.length)
    const at = this.length,
      { words: w, floats: f } = this
    w.set([OP.add, id, MOTION[body.motion], BUILT_IN_FILTER[filter], kind, flags], at)
    f.set(body.position, at + 6)
    f.set(body.rotation, at + 9)
    f.set(size, at + 13)
    f.set([body.mass, body.density, body.friction, body.restitution, body.gravityScale], at + 16)
    f.set(body.damping, at + 21)
    w.set([vertices.length / 3, data.length], at + 23)
    // The centre of mass stays the shape's, and the inertia as it is.
    f.set([body.maxAngularVelocity, 0, 0, 0, 1, 1, 1], at + 25)
    f.set(vertices, at + ADD_WORDS)
    w.set(data, at + ADD_WORDS + vertices.length)
    this.length = at + ADD_WORDS + vertices.length + data.length
  }
  /** Removes a body for good; what rested on it is woken. */
  remove(slot: number) {
    this.put([OP.remove, (slot | REMOVE_WAKES) >>> 0])
  }
  teleport(slot: number, position: ArrayLike<number>, rotation: ArrayLike<number>) {
    this.put([OP.teleport, slot], [...Array.from(position), ...Array.from(rotation)])
  }
  velocity(slot: number, linear: ArrayLike<number>) {
    this.put([OP.velocity, slot], linear)
  }
  angularVelocity(slot: number, angular: ArrayLike<number>) {
    this.put([OP.angularVelocity, slot], angular)
  }
  impulse(slot: number, impulse: ArrayLike<number>) {
    this.put([OP.impulse, slot], impulse)
  }
  /** Adds an impulse at a point of the world: it turns the body as well. */
  impulseAt(slot: number, impulse: ArrayLike<number>, point: ArrayLike<number>) {
    this.put([OP.impulseAt, slot], [...Array.from(impulse), ...Array.from(point)])
  }
  gravity(vector: ArrayLike<number>) {
    this.put([OP.gravity], vector)
  }
  /** The words written so far, valid until the next write; the writer emptied. */
  take() {
    const words = this.words.subarray(0, this.length)
    this.length = 0
    return words
  }
}
