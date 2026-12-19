# Extending the library

Three kinds of change exist. Pick the smallest one that fits.

| You want | You add | Files |
|---|---|---|
| A new kind of body, run by an existing driver | a role | `core/roles.json` |
| A new engine for a role | a driver | one folder in `drivers/`, one name in `roles.json` |
| A new feature inside Jolt, that a build may leave out | a Jolt module | `drivers/jolt/`, `modules.h`, `CMakeLists.txt` |

Rules for all three:

- Jolt is consumed, never edited ([AGENTS.md](../AGENTS.md), rule 7).
- A driver imports the core, never another driver. Only the world (`web/src/world.ts`) knows several.
- A driver refuses what it cannot do. It never does it wrongly in silence.

## Add a role

1. Add the role to `core/roles.json`. Give it a name of lower case letters only, its drivers (the
   preferred one first, each once) and `meets`.
2. Use `"meets": "all"` for a body that collides with every body. Use `"static"` for a body that
   collides with the static bodies only.
3. Run `npm run generate` in `web/`. It prints `core/roles.h`, `core/roles.rs` and `web/src/roles.ts`.
4. Run `npm run check`. It fails when a printed file is stale.
5. Make sure a driver in the list can serve the role. A role that no driver serves is refused.

A role with `meets: static` cannot be a static body. `add` throws a `RangeError` for it.

## Add a driver

A driver is an object that holds the contract of `web/src/driver.ts`.

| Member | Needed | What it does |
|---|---|---|
| `name` | yes | the name that `roles.json` uses |
| `serves(body)` | yes | answers `true`, or the reason it refuses this body now, in words |
| `add(id, body)`, `remove(id)` | yes | a body enters or leaves |
| `step(seconds)` | yes | one fixed step |
| `pose(id)` | yes | `{ position, rotation, exact }`: the place it can give now, and whether it is exact |
| `state(id)` | yes | the last known state, as a `BodyState`: what another driver goes on from |
| `dispose()` | yes | frees everything |
| `stopped()` | no | the reason the driver can hold its bodies no more; `undefined` while it can |
| `addStatic(id, body)`, `removeStatic(id)` | no | the static bodies, told to a driver that does not simulate them and whose own bodies meet them |
| `setVelocity`, `impulse`, `teleport` | no | what a game does to a body. When absent, the body moves by itself once added. |

Steps:

1. Create `drivers/<name>/`. Import only from `web/src` (the types `Body`, `Driver`, `Pose`, the
   `settings`) and from files of your own folder.
2. Write the driver. The example below holds the minimum.
3. Add the driver name to the `drivers` list of the roles in `roles.json`. Run `npm run generate`.
4. Give the driver to the world. `createPhysics` builds its list of drivers by hand. Add yours there
   with its options, or call `createWorld({ drivers })` yourself.
5. Add tests under `drivers/<name>/`. Add that folder to the `test` script in `web/package.json`, to
   `include` in `web/tsconfig.json` and `web/tsconfig.build.json`, and to `exports` if it is public.

```ts
import { createWorld, type Body, type BodyState, type Driver, type Pose } from 'trillion3d-physics'

export function createFloatDriver(): Driver {
  const held = new Map<number, BodyState>()
  const state = (id: number): BodyState => {
    const one = held.get(id)
    if (!one) throw new RangeError(`no body has the id ${id}`)
    return one
  }
  return {
    name: 'float',
    serves: (body: Body) => (body.shape.type === 'sphere' ? true : 'it takes spheres only'),
    add: (id, body) => {
      const { position, rotation, linear, angular, asleep } = body
      held.set(id, { position, rotation, linear, angular, asleep })
    },
    remove: (id) => void held.delete(id),
    step: (seconds) => {
      for (const one of held.values())
        one.position = [one.position[0], one.position[1] + seconds, one.position[2]]
    },
    pose: (id): Pose => {
      const { position, rotation } = state(id)
      return {
        position: [position[0], position[1], position[2]],
        rotation: [rotation[0], rotation[1], rotation[2], rotation[3]],
        exact: true,
      }
    },
    state,
    dispose: () => held.clear(),
  }
}

const world = createWorld({
  drivers: [createFloatDriver()],
  roles: { balloon: { drivers: ['float'], meets: 'all' } }, // a role table of its own, for this example
})
world.add({ role: 'balloon', shape: { type: 'sphere', radius: 1 }, position: [0, 0, 0] })
world.step(1 / 60)
```

What the world does with a driver:

- **At `add`:** it asks each driver of the role, in order. It calls `stopped()` first, then
  `serves(body)`. The first that answers `true` takes the body. When none does, the world throws an
  `UnservedRoleError` with each reason.
- **At each `step`:** it calls `stopped()`. A driver that answers a reason leaves. Its bodies are
  read with `state(id)`, removed, and added to the next driver of their role. The game is told once
  through `onFallback`.
- **For a static body:** the world calls `addStatic` and `removeStatic` on every driver that has them.
- **For acts:** the world refuses `setVelocity`, `impulse` and `teleport` on a role with
  `meets: static`, and on a driver that lacks the call.

A driver that does not run on the CPU of the calling thread (a GPU driver) takes the device from
its host. It never opens one.

## Add a Jolt module

A module is a feature of the Jolt driver that a build can leave out. The ragdoll is the only module
today. `drivers/jolt/modules.h` is the one file that names a module.

How it works:

- The world, the joints and the water call named **points** in `modules.h`. They never name a module.
- Each point is an inline function. It calls the module with `if constexpr (HAS_<MODULE>)`. A module
  left out costs nothing, and its functions are declared in `modules.h` alone.
- A build with every module computes exactly what it computed before the module system.

Steps, with the ragdoll as the model:

1. Put the sources in `drivers/jolt/<module>/`.
2. In `CMakeLists.txt`, add `option(<MODULE> ... ON)`. Like `RAGDOLL`, set `TRILLION_<MODULE>=1` or
   `0` in `MODULES`, and add the sources and the exported functions only when it is on.
3. In `modules.h`, add an `#ifndef TRILLION_<MODULE>` guard with `#error`, a `HAS_<MODULE>` constant,
   and the declarations of the module's functions.
4. Add a call to the module in each point it needs ([architecture.md](architecture.md#modules-of-the-jolt-driver)
   lists them). Keep the `else` branch neutral: `false`, `0` or nothing.
5. For a command: extend `isModuleCommand` and `moduleCommand`. Today `moduleCommand` calls the
   ragdoll alone. A second module needs a chain there.
6. Build with the option off. The command of a module left out must answer `BAD_COMMAND`.

Limits to know:

- The opcodes and the word layouts are printed from the engine
  (`drivers/jolt/world/layout.h`). A new opcode needs a change in the engine first.
- The CI builds the module with `-DRAGDOLL=OFF` after it moves `drivers/jolt/ragdoll/` away. It then
  checks that `jolt_step` is exported and `jolt_ragdolls` is not. Add the same check for a new module.
- A change that is not meant to move the simulation must give the same web modules, byte for byte
  (AGENTS.md, rule 1).
