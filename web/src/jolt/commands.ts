import type { Body } from '../body.ts'
import { CHANNEL, channelMask } from '../filter.ts'
import {
  ADD_WORDS,
  BUILT_IN_FILTER,
  FILTER_BIT,
  FLAG,
  MAX_FILTERS,
  MOTION,
  OP,
  REMOVE_WAKES,
} from './layout.ts'
import { shapeWords } from './shapeWords.ts'

/** A mask of 64 channels as the module reads it: its low word, then its high one. */
export const maskWords = (mask: bigint) => [Number(mask & 0xffffffffn), Number(mask >> 32n)]

/** The ids the module gives the filters it defines itself: the first free one comes after. */
const FIRST_FILTER = Object.keys(BUILT_IN_FILTER).length

/** The words kept for the next commands; a longer lot's go once it has run. */
export const KEPT_WORDS = 1 << 20
/** The words a writer has room for at first, and again once a longer lot's are gone. */
const FIRST_WORDS = 1024

/** A growable buffer of command words: a step's are written here, then run by the module at once. */
export class CommandWriter {
  private words = new Uint32Array(FIRST_WORDS)
  private floats = new Float32Array(this.words.buffer)
  /** Words written since the last `take`. */
  length = 0
  /** The id of each filter defined, by its words: the module never forgets one. */
  private filters = new Map<string, number>()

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
  /** The id of the filter of `body`, defined by the first body that has it. */
  private filterOf({ motion, meets, filter }: Body) {
    const debris = meets === 'static'
    // Debris stop on the static bodies alone, and no query meets them: the GPU's answer none.
    const stops = debris ? channelMask([CHANNEL.static]) : filter.stops
    const switches =
      FILTER_BIT.physics |
      (debris ? 0 : FILTER_BIT.query) |
      (motion === 'static' ? FILTER_BIT.still : 0)
    const words = [filter.channel, switches, ...maskWords(stops), ...maskWords(filter.senses)],
      key = words.join()
    const known = this.filters.get(key)
    if (known !== undefined) return known
    const id = FIRST_FILTER + this.filters.size
    if (id >= MAX_FILTERS) throw new RangeError(`over ${MAX_FILTERS} different filters`)
    this.filters.set(key, id)
    this.put([OP.filter, id, ...words])
    return id
  }
  /** Creates `body` under the engine id `id`. */
  add(id: number, body: Body) {
    const { kind, size, vertices = [], data = [] } = shapeWords(body.shape),
      filter = this.filterOf(body)
    const flags =
      (body.meets === 'static' ? FLAG.decorative : 0) |
      (body.sensor ? FLAG.sensor : 0) |
      (body.contacts ? FLAG.events : 0) |
      (body.continuous ? FLAG.ccd : 0) |
      (body.asleep ? FLAG.asleep : 0)
    this.reserve(ADD_WORDS + vertices.length + data.length)
    const at = this.length,
      { words: w, floats: f } = this
    w.set([OP.add, id, MOTION[body.motion], filter, kind, flags], at)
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
  /** Sends a kinematic body to a place, which it reaches as the next step ends. */
  moveKinematic(slot: number, position: ArrayLike<number>, rotation: ArrayLike<number>) {
    this.put([OP.moveKinematic, slot], [...Array.from(position), ...Array.from(rotation)])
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
    if (this.words.length > KEPT_WORDS) {
      this.words = new Uint32Array(FIRST_WORDS)
      this.floats = new Float32Array(this.words.buffer)
    }
    return words
  }
  /** What `back` returns to: the words written so far and the filters they define. */
  mark() {
    return { length: this.length, filters: this.filters.size }
  }
  /** Forgets what was written since `mark`, none of it taken. */
  back(mark: ReturnType<CommandWriter['mark']>) {
    this.length = mark.length
    for (const key of [...this.filters.keys()].slice(mark.filters)) this.filters.delete(key)
  }
}
