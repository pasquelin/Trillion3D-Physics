// Builds the package into `build/`: its JavaScript and types, the Jolt module and the notices that
// travel with it. `--wasm <path>` names the module; by default, the one this repository's CMake
// build wrote (README.md, "The web module").
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const { values } = parseArgs({ options: { wasm: { type: 'string' } } })
const wasm = values.wasm ?? at('../../build/joltPhysics/joltPhysics.wasm')
if (!existsSync(wasm)) throw new Error(`no Jolt module at ${wasm}: build it, or name one by --wasm`)

const out = at('../build/')
for (const folder of ['web', 'drivers']) rmSync(`${out}${folder}`, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const { status } = spawnSync(
  process.execPath,
  [at('../node_modules/typescript/bin/tsc'), '-p', at('../tsconfig.build.json')],
  { stdio: 'inherit' },
)
// No status where the system killed it.
if (status !== 0) process.exit(status ?? 1)
cpSync(wasm, `${out}joltPhysics.wasm`)
for (const notice of ['LICENSE', 'THIRD_PARTY_NOTICES.md'])
  cpSync(at(`../../${notice}`), `${out}${notice}`)
