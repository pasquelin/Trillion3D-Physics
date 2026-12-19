# Architecture

An object names a **role**. The **router** picks a **driver** for it. A driver runs one engine.

```
core/                 what every driver and every language shares
  roles.json          the one table of roles: drivers by preference, settings
drivers/
  jolt/               Jolt Physics behind the flat C API
    world/            bodies, shapes, commands, contacts, queries, poses
    character/ joints/ vehicle/ soft/ water/ terrain/
    ragdoll/          a module: a build can leave it out
  debris-gpu/         debris stepped on the GPU: WGSL, its record layout, its static world
web/                  the npm package (TypeScript)
rust/                 the crates.io package
cook/  bench/  docs/
JoltPhysics/          the pinned upstream, never edited
```

## Roles

| Role | Drivers, by preference |
|---|---|
| `prop`, `character`, `ragdoll`, `vehicle`, `wall`, `cloth`, `hair`, `crowd` | `jolt` |
| `debris` | `debris-gpu`, `jolt` |

- `core/roles.json` is the only place a role is written. A script prints it for each language
  (`roles.h`, `roles.ts`, `roles.rs`). A check fails when a printed file is stale.
- A body without a role is a `prop`.
- A role no driver of the host can serve is refused with an error that names the role and the drivers.

## The router

A pure function: `route(role, host) -> driver`. `host` lists the drivers that are ready. The first
preferred driver that is ready wins. It runs once per added body, never per step.

A driver that fails while it runs (a lost GPU device) leaves the host. Its bodies are added again to
the next driver of their role, from the last state known. The page is told once.

## The driver contract

| Call | What it does |
|---|---|
| `name`, `serves(body)` | its identity; whether it takes this body (a shape it lacks, a full budget) |
| `add(id, body)`, `remove(id)` | a body enters or leaves |
| `step(seconds)` | one fixed step |
| `pose(id)` | the place and turn it can give now, and whether they are exact |
| `dispose()` | frees everything |

- A driver imports the core, never another driver. The router is the only code that knows several.
- What a driver cannot do it refuses at `add`, through `serves`. It never does it wrongly in silence.
- A driver added later (a neural cloth, a capsule crowd) is one folder and one name in `roles.json`.

## Debris

Debris meet the static world. They meet neither each other nor the game's bodies, on both drivers.
`pose` gives the exact place once a body rests, and the start place while it flies, marked not exact.
The host lends its GPU device. The library never opens one.

Excluded for patent reasons: augmented vertex block descent (AVBD), mass split by contact count, one
rigid pipeline shared between CPU and GPU.

## Modules of the Jolt driver

A module plugs into named points: its commands, before the step, after the step, contacts. The world
calls these points and names no module. `-DRAGDOLL=OFF` builds without the ragdoll; its commands are
then refused as `BAD_COMMAND`. A build with every module computes exactly what it computed before.
