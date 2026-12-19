// Collision filters. A body is on one channel of 64, and answers each channel by a stop, a sense or
// nothing. Two bodies meet by the lesser of their two answers.

/** The channels bodies are on when the game names none. Take your own from 14 up: the library keeps
 *  those below. */
export const CHANNEL = {
  /** Static bodies, and no other body: what debris stop on. */
  static: 0,
  /** Kinematic and dynamic bodies. */
  moving: 5,
  /** Sensors, which no query meets unless it names this channel. */
  sensor: 8,
} as const
export const CHANNELS = 64

/** What a body is to the others. */
export type Filter = {
  /** The channel it is on, from 0 to 63. */
  channel: number
  /** The channels it stops on: all by default, less those it senses. */
  stops?: readonly number[]
  /** The channels it passes through and reports as contacts: none by default. */
  senses?: readonly number[]
}

/** A filter as a driver takes it: a bit a channel, none in both masks. */
export type CheckedFilter = { channel: number; stops: bigint; senses: bigint }

export const EVERY_CHANNEL = (1n << BigInt(CHANNELS)) - 1n
const bit = (channel: number) => 1n << BigInt(channel)

function checkedChannel(channel: number) {
  if (!Number.isInteger(channel) || channel < 0 || channel >= CHANNELS)
    throw new RangeError(`${channel} is no channel: a whole number from 0 to ${CHANNELS - 1}`)
  return channel
}

/** The mask of `channels`, a bit each. */
export const channelMask = (channels: readonly number[]) =>
  channels.reduce((mask, channel) => mask | bit(checkedChannel(channel)), 0n)

export function checkedFilter({ channel, stops, senses = [] }: Filter): CheckedFilter {
  const sensed = channelMask(senses),
    stopped = stops ? channelMask(stops) : EVERY_CHANNEL
  return { channel: checkedChannel(channel), stops: stopped & ~sensed, senses: sensed }
}

/** Whether debris stop on a static body: on every driver alike. */
export const stopsDebris = (body: { sensor: boolean; filter: CheckedFilter }) =>
  !body.sensor &&
  body.filter.channel === CHANNEL.static &&
  (body.filter.stops & bit(CHANNEL.moving)) !== 0n
