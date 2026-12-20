// What a step tells of the bodies that asked for their contacts.
import { EVENT, EVENT_WORDS } from './layout.ts'

/** Two bodies that began or ceased to touch in the last step. `a` is the one added first. */
export type Contact =
  | {
      type: 'enter'
      a: number
      b: number
      /** They pass through each other: one is a sensor, or they sense each other. */
      passes: boolean
      /** N·s, estimated before the step solved it; 0 where they pass. */
      impulse: number
      /** Where they touch, on the surface of one of the two, metres. */
      point: [number, number, number]
    }
  | { type: 'leave'; a: number; b: number }

/** The contacts in the event records `words`, each body named by `bodyOf` its engine id: a pair with
 *  a body it does not name is left out. */
export function readContacts(words: Uint32Array, bodyOf: (engine: number) => number | undefined) {
  const floats = new Float32Array(words.buffer, words.byteOffset, words.length),
    contacts: Contact[] = []
  for (let at = 0; at < words.length; at += EVENT_WORDS) {
    const type = words[at],
      one = bodyOf(words[at + 1]),
      other = bodyOf(words[at + 2])
    if (one === undefined || other === undefined) continue
    const a = Math.min(one, other),
      b = Math.max(one, other)
    if (type === EVENT.end) contacts.push({ type: 'leave', a, b })
    else if (type === EVENT.begin || type === EVENT.overlap)
      contacts.push({
        type: 'enter',
        a,
        b,
        passes: type === EVENT.overlap,
        impulse: floats[at + 3],
        point: [floats[at + 4], floats[at + 5], floats[at + 6]],
      })
  }
  return contacts
}
