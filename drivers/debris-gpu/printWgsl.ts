// Prints the debris step's program as `debrisStep.wgsl`, which a native host loads as it is (Rust:
// `include_str!`): `node drivers/debris-gpu/printWgsl.ts`, and `--check` to refuse a stale file.
import { print } from '../../core/printed.ts'
import { DEBRIS_STEP_PROGRAM } from './debrisStepWgsl.ts'

export const printedWgsl = () =>
  new Map([[new URL('debrisStep.wgsl', import.meta.url), `${DEBRIS_STEP_PROGRAM}\n`]])

if (import.meta.main) print(printedWgsl())
